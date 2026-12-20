#include "Orca2Service.hpp"

#include "Orca2Events.hpp"

// Same include order as ConnectionProcessManager.cpp: a pid_t macro from the precompiled header breaks boost::process.
#undef pid_t

#include <boost/process.hpp>
#ifdef _WIN32
#include <boost/nowide/convert.hpp>
#include <boost/process/windows.hpp>
#else
#include <signal.h>
#include <sys/types.h>
#endif

#include <boost/filesystem.hpp>
#include <boost/interprocess/exceptions.hpp>
#include <boost/interprocess/sync/file_lock.hpp>
#include <boost/log/trivial.hpp>
#include <boost/nowide/fstream.hpp>

#include <wx/app.h>

#include "libslic3r/AppConfig.hpp"
#include "libslic3r/Utils.hpp"
#include "slic3r/GUI/GUI_App.hpp"
#ifdef _WIN32
#include "slic3r/Utils/Http.hpp"
#endif

#include <atomic>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <iterator>
#include <mutex>
#include <random>
#include <thread>
#include <utility>
#include <vector>

namespace bp  = boost::process;
namespace bip = boost::interprocess;
namespace fs  = boost::filesystem;

namespace Slic3r { namespace GUI { namespace Orca2 {

namespace {

constexpr auto PORT_FILE_TIMEOUT = std::chrono::seconds(30);
constexpr auto PORT_FILE_POLL    = std::chrono::milliseconds(100);
constexpr auto STOP_GRACE        = std::chrono::seconds(5);
#ifdef _WIN32
constexpr auto SHUTDOWN_GRACE = std::chrono::seconds(3); // after POST /shutdown, before TerminateProcess
#endif

fs::path orca2_dir() { return fs::path(Slic3r::data_dir()) / "orca2"; }

#ifndef NDEBUG
std::string getenv_str(const char* name)
{
    const char* value = std::getenv(name);
    return value != nullptr ? std::string(value) : std::string();
}
#endif

// The port file holds the bound port as plain digits, written atomically by orca2d (write + rename).
// 0 = not there yet; -1 = there but not a port this host accepts (digits only, 1024-65535).
int read_port_file(const fs::path& path)
{
    boost::system::error_code ec;
    if (!fs::exists(path, ec))
        return 0;
    boost::nowide::ifstream in(path.string());
    if (!in)
        return 0;
    std::string text((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    while (!text.empty() && std::isspace(static_cast<unsigned char>(text.back())))
        text.pop_back();
    if (text.empty() || text.size() > 5 || text.find_first_not_of("0123456789") != std::string::npos)
        return -1;
    const int port = std::stoi(text);
    return port >= 1024 && port <= 65535 ? port : -1;
}

fs::path default_helper_path()
{
#ifdef _WIN32
    const char* exe_name = "orca2d.exe";
#else
    const char* exe_name = "orca2d";
#endif
    return fs::path(resources_dir()) / "orca2" / "orca2d" / exe_name;
}

// Best effort: whatever an earlier session downloaded for Prepare. Nothing there is in use once this process holds
// the data folder, since only the process holding it writes there.
void empty_open_dir()
{
    boost::system::error_code ec;
    const fs::path            dir(open_dir());
    if (!fs::is_directory(dir, ec))
        return;
    for (fs::directory_iterator it(dir, ec), end; !ec && it != end; it.increment(ec)) {
        boost::system::error_code remove_error;
        fs::remove_all(it->path(), remove_error);
    }
}

} // namespace

bool enabled()
{
    // Changing the preference needs a restart, so the first answer is kept for the whole session.
    static int cached = -1;
    if (cached < 0) {
        AppConfig* config = wxGetApp().app_config;
        if (config == nullptr)
            return false;
        cached = config->get("app", "enable_orca2") == "true" ? 1 : 0;
    }
    return cached == 1;
}

std::string random_hex(std::size_t bytes)
{
    std::random_device                      rd;
    std::uniform_int_distribution<unsigned> byte(0, 255);
    static const char                       hex[] = "0123456789abcdef";
    std::string                             text;
    text.reserve(bytes * 2);
    for (std::size_t i = 0; i < bytes; ++i) {
        const unsigned b = byte(rd);
        text.push_back(hex[b >> 4]);
        text.push_back(hex[b & 0xF]);
    }
    return text;
}

std::string open_dir() { return (orca2_dir() / "open").string(); }

struct Service::Impl
{
    mutable std::mutex                 mutex;
    State                              state{State::Off};
    int                                port{0};
    std::string                        token;
    std::string                        error;
    bool                               held_elsewhere{false};
    std::vector<std::function<void()>> pending;
    std::unique_ptr<bp::child>         child; // created and polled by the worker; touched elsewhere only once Ready or joined
    // <data_dir>/orca2/orca2d.lock, held from a successful start until stop(): one helper per data folder.
    std::unique_ptr<bip::file_lock> lock;
    std::thread                     worker;
    std::atomic<bool>               stop_requested{false};
    // Cleared by stop(): callbacks already queued with CallAfter check it and do nothing afterwards.
    std::shared_ptr<std::atomic<bool>> alive;

    void dispatch(std::function<void()> cb)
    {
        std::shared_ptr<std::atomic<bool>> guard;
        {
            std::lock_guard<std::mutex> lock_guard(mutex);
            guard = alive;
        }
        if (wxTheApp == nullptr || !guard || !guard->load())
            return;
        wxTheApp->CallAfter([guard, cb = std::move(cb)]() {
            if (guard->load())
                cb();
        });
    }

    void settle(State new_state, int new_port, std::string new_error, bool busy = false)
    {
        std::vector<std::function<void()>> callbacks;
        {
            std::lock_guard<std::mutex> lock_guard(mutex);
            if (stop_requested.load())
                return;
            state          = new_state;
            port           = new_port;
            error          = std::move(new_error);
            held_elsewhere = busy;
            callbacks.swap(pending);
        }
        for (auto& cb : callbacks)
            dispatch(std::move(cb));
    }

    void fail(const std::string& message, bool busy = false)
    {
        BOOST_LOG_TRIVIAL(error) << "orca2d: " << message;
        settle(State::Failed, 0, message, busy);
    }

    // True when this process now holds the data folder (or already did).
    bool acquire_lock(const fs::path& lock_file, std::string& failure)
    {
        {
            std::lock_guard<std::mutex> lock_guard(mutex);
            if (lock)
                return true;
        }
        try {
            {
                // file_lock needs an existing file. Opened for append, so another holder's file is left as it is.
                boost::nowide::ofstream touch(lock_file.string(), std::ios::app);
            }
#ifdef BOOST_INTERPROCESS_WCHAR_NAMED_RESOURCES
            auto candidate = std::make_unique<bip::file_lock>(lock_file.wstring().c_str());
#else
            auto candidate = std::make_unique<bip::file_lock>(lock_file.string().c_str());
#endif
            if (!candidate->try_lock())
                return false;
            std::lock_guard<std::mutex> lock_guard(mutex);
            lock = std::move(candidate);
            return true;
        } catch (const bip::interprocess_exception& e) {
            failure = std::string("cannot lock ") + lock_file.string() + ": " + e.what();
            return false;
        }
    }

    void run(const std::string& token_copy)
    {
        const fs::path data_dir  = orca2_dir();
        const fs::path log_dir   = data_dir / "logs";
        const fs::path port_file = data_dir / "orca2d.port";
        const fs::path log_file  = log_dir / "orca2d.stdout.log";

        fs::path executable = default_helper_path();
        // Development overrides, compiled into debug builds only.
#ifndef NDEBUG
        const std::string cmd_override = getenv_str("ORCA2D_CMD");
        if (!cmd_override.empty()) {
            boost::system::error_code ec;
            executable = fs::is_regular_file(fs::path(cmd_override), ec) ? fs::path(cmd_override) : fs::path();
        }
#endif
        {
            boost::system::error_code ec;
            if (!executable.empty() && !fs::is_regular_file(executable, ec)) {
                fail("the helper service is not installed (expected " + executable.string() + ")");
                return;
            }
        }

        std::string web_dir;
#ifndef NDEBUG
        web_dir = getenv_str("ORCA2D_WEB_DIR");
#endif
        if (web_dir.empty())
            web_dir = (fs::path(resources_dir()) / "orca2" / "web").string();

        {
            boost::system::error_code ec;
            fs::create_directories(log_dir, ec);
            if (ec) {
                fail("cannot create " + log_dir.string() + ": " + ec.message());
                return;
            }
        }

        std::string lock_failure;
        if (!acquire_lock(data_dir / "orca2d.lock", lock_failure)) {
            if (!lock_failure.empty())
                fail(lock_failure);
            else
                fail("the helper service is already running for " + data_dir.string() + " in another Snapmaker Orca process",
                     true);
            return;
        }

        empty_open_dir();

        {
            // A stale file from a previous run would be read as this run's port, so it must be gone.
            boost::system::error_code ec;
            fs::remove(port_file, ec);
            boost::system::error_code exists_error;
            if (ec || fs::exists(port_file, exists_error)) {
                fail("cannot remove the stale port file " + port_file.string() + (ec ? ": " + ec.message() : std::string()));
                return;
            }
        }

        // Paths travel as UTF-8 (boost::filesystem is imbued with UTF-8 at startup); on Windows the whole environment
        // is built wide so they reach the child intact whatever the system code page.
#ifdef _WIN32
        bp::wenvironment env = boost::this_process::wenvironment();
        const auto       set = [&env](const char* key, const std::string& utf8) {
            env[boost::nowide::widen(key)] = boost::nowide::widen(utf8);
        };
#else
        bp::environment env = boost::this_process::environment();
        const auto      set = [&env](const char* key, const std::string& utf8) { env[key] = utf8; };
#endif
        set("ORCA2D_TOKEN", token_copy);
        set("ORCA2D_DATA_DIR", data_dir.string());
        set("ORCA2D_PARENT_PID", std::to_string(boost::this_process::get_id()));
        set("ORCA2D_PORT_FILE", port_file.string());
        set("ORCA2D_WEB_DIR", web_dir);

        std::unique_ptr<bp::child> spawned;
        std::error_code            launch_error;
        try {
            const auto out = (bp::std_out & bp::std_err) > log_file;
            if (!executable.empty()) {
                BOOST_LOG_TRIVIAL(info) << "orca2d: launching " << executable;
                // The path itself, not a string: boost::process then passes it to the OS in its native (wide on
                // Windows) form, as ConnectionProcessManager does.
#ifdef _WIN32
                spawned = std::make_unique<bp::child>(executable, env, out, bp::std_in < bp::null, bp::windows::create_no_window,
                                                      launch_error);
#else
                spawned = std::make_unique<bp::child>(executable, env, out, bp::std_in < bp::null, launch_error);
#endif
            }
#ifndef NDEBUG
            else {
                BOOST_LOG_TRIVIAL(info) << "orca2d: launching ORCA2D_CMD override: " << cmd_override;
#ifdef _WIN32
                spawned = std::make_unique<bp::child>(bp::cmd = cmd_override, env, out, bp::std_in < bp::null,
                                                      bp::windows::create_no_window, launch_error);
#else
                spawned = std::make_unique<bp::child>(bp::cmd = cmd_override, env, out, bp::std_in < bp::null, launch_error);
#endif
            }
#endif
        } catch (const std::exception& e) {
            fail(std::string("failed to launch the helper service: ") + e.what());
            return;
        }
        if (launch_error || !spawned) {
            fail("failed to launch the helper service: " + (launch_error ? launch_error.message() : std::string("no command")));
            return;
        }

        bp::child* proc = spawned.get();
        {
            std::lock_guard<std::mutex> lock_guard(mutex);
            child = std::move(spawned);
        }

        const auto deadline = std::chrono::steady_clock::now() + PORT_FILE_TIMEOUT;
        while (!stop_requested.load()) {
            const int found = read_port_file(port_file);
            if (found > 0) {
                BOOST_LOG_TRIVIAL(info) << "orca2d: ready on 127.0.0.1:" << found;
                settle(State::Ready, found, {});
                return;
            }
            if (found < 0) {
                terminate_child(*proc, 0, {});
                fail("the helper service reported an invalid port in " + port_file.string());
                return;
            }
            std::error_code ec;
            if (!proc->running(ec)) {
                fail("the helper service exited during startup (exit code " + std::to_string(proc->exit_code()) + "); see " +
                     log_file.string());
                return;
            }
            if (std::chrono::steady_clock::now() >= deadline) {
                terminate_child(*proc, 0, {});
                fail("the helper service did not report a port within 30 seconds; see " + log_file.string());
                return;
            }
            std::this_thread::sleep_for(PORT_FILE_POLL);
        }
    }

    // POSIX: SIGTERM, up to STOP_GRACE for a clean exit, then kill.
    // Windows: there is no SIGTERM, so ask the helper to shut down over HTTP (POST /shutdown with the token) when its
    // port is known, wait up to SHUTDOWN_GRACE, then TerminateProcess. Always waits, so the child is reaped.
    static void terminate_child(bp::child& proc, int port, const std::string& token)
    {
        std::error_code ec;
        if (!proc.running(ec))
            return;
#ifndef _WIN32
        (void) port;
        (void) token;
        ::kill(proc.id(), SIGTERM);
        const auto deadline = std::chrono::steady_clock::now() + STOP_GRACE;
        while (proc.running(ec) && std::chrono::steady_clock::now() < deadline)
            std::this_thread::sleep_for(std::chrono::milliseconds(50));
        if (!proc.running(ec))
            return;
#else
        if (port > 0 && !token.empty()) {
            Http::post("http://127.0.0.1:" + std::to_string(port) + "/shutdown")
                .header("Authorization", "Bearer " + token)
                .timeout_connect(1)
                .timeout_max(2)
                .on_error([](std::string, std::string, unsigned) {}) // the helper may already be gone
                .perform_sync();
            const auto deadline = std::chrono::steady_clock::now() + SHUTDOWN_GRACE;
            while (proc.running(ec) && std::chrono::steady_clock::now() < deadline)
                std::this_thread::sleep_for(std::chrono::milliseconds(50));
            if (!proc.running(ec))
                return;
        }
#endif
        proc.terminate(ec);
        proc.wait(ec);
    }
};

Service& Service::instance()
{
    static Service service;
    return service;
}

Service::Service() : m_impl(std::make_unique<Impl>()) {}

Service::~Service()
{
    // Static destruction: no logging, no UI. stop() was normally called from GUI_App already.
    m_impl->stop_requested = true;
    if (m_impl->alive)
        m_impl->alive->store(false);
    if (m_impl->worker.joinable())
        m_impl->worker.join();
    if (m_impl->child)
        Impl::terminate_child(*m_impl->child, 0, {});
    m_impl->lock.reset();
}

void Service::start()
{
    if (!enabled() || !wxGetApp().is_editor())
        return;

    std::string token_copy;
    {
        std::lock_guard<std::mutex> lock(m_impl->mutex);
        if (m_impl->state != State::Off || m_impl->worker.joinable())
            return;
        m_impl->state = State::Starting;
        m_impl->port  = 0;
        m_impl->error.clear();
        m_impl->held_elsewhere = false;
        m_impl->token          = random_hex(32);
        token_copy             = m_impl->token;
        m_impl->stop_requested = false;
        m_impl->alive          = std::make_shared<std::atomic<bool>>(true);
    }
    m_impl->worker = std::thread([impl = m_impl.get(), token_copy]() { impl->run(token_copy); });
}

void Service::stop()
{
    Events::shutdown(); // first, so no event is still being posted to a service that is going away
    stop_helper();
}

void Service::restart()
{
    if (!enabled())
        return;
    stop_helper();
    start();
}

void Service::stop_helper()
{
    m_impl->stop_requested = true;
    if (m_impl->alive)
        m_impl->alive->store(false);
    if (m_impl->worker.joinable())
        m_impl->worker.join();

    std::unique_ptr<bp::child>      proc;
    std::unique_ptr<bip::file_lock> lock;
    int                             port = 0;
    std::string                     token;
    {
        std::lock_guard<std::mutex> guard(m_impl->mutex);
        if (m_impl->state == State::Off && !m_impl->child && !m_impl->lock)
            return;
        proc = std::move(m_impl->child);
        lock = std::move(m_impl->lock);
        port = m_impl->state == State::Ready ? m_impl->port : 0;
        token         = m_impl->token;
        m_impl->state = State::Off;
        m_impl->port  = 0;
        m_impl->error.clear();
        m_impl->held_elsewhere = false;
        m_impl->pending.clear();
    }
    if (proc) {
        BOOST_LOG_TRIVIAL(info) << "orca2d: stopping";
        Impl::terminate_child(*proc, port, token);
    }
    // Released only after the helper is gone, so a second process cannot start one on the same folder meanwhile.
    lock.reset();
}

Service::State Service::state() const
{
    std::lock_guard<std::mutex> lock(m_impl->mutex);
    return m_impl->state;
}

std::string Service::base_url() const
{
    std::lock_guard<std::mutex> lock(m_impl->mutex);
    if (m_impl->state != State::Ready)
        return {};
    return "http://127.0.0.1:" + std::to_string(m_impl->port);
}

std::string Service::token() const
{
    std::lock_guard<std::mutex> lock(m_impl->mutex);
    return m_impl->token;
}

std::string Service::error() const
{
    std::lock_guard<std::mutex> lock(m_impl->mutex);
    return m_impl->error;
}

bool Service::held_elsewhere() const
{
    std::lock_guard<std::mutex> lock(m_impl->mutex);
    return m_impl->state == State::Failed && m_impl->held_elsewhere;
}

bool Service::child_alive() const
{
    std::lock_guard<std::mutex> lock(m_impl->mutex);
    // Once Ready the worker no longer touches the child, so polling it here does not race. running() also collects
    // the exit status of a child that has died, so it does not linger as a zombie.
    if (m_impl->state != State::Ready || !m_impl->child)
        return false;
    std::error_code ec;
    return m_impl->child->running(ec);
}

void Service::when_settled(std::function<void()> cb)
{
    if (!cb)
        return;
    {
        std::lock_guard<std::mutex> lock(m_impl->mutex);
        if (m_impl->state != State::Ready && m_impl->state != State::Failed) {
            m_impl->pending.push_back(std::move(cb));
            return;
        }
    }
    m_impl->dispatch(std::move(cb));
}

}}} // namespace Slic3r::GUI::Orca2
