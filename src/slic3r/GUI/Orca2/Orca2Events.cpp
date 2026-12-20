#include "Orca2Events.hpp"

#include "Orca2Service.hpp"

#include "libslic3r/Print.hpp"
#include "slic3r/GUI/GUI.hpp"
#include "slic3r/GUI/PartPlate.hpp"
#include "slic3r/GUI/Plater.hpp"
#include "slic3r/Utils/Http.hpp"

#include "nlohmann/json.hpp"

#include <boost/algorithm/string/predicate.hpp>
#include <boost/filesystem/operations.hpp>
#include <boost/filesystem/path.hpp>
#include <boost/log/trivial.hpp>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <deque>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>

namespace fs = boost::filesystem;

namespace Slic3r { namespace GUI { namespace Orca2 { namespace Events {

namespace {

constexpr std::size_t MAX_QUEUED      = 32; // oldest events are dropped beyond this
constexpr int         MAX_ATTEMPTS    = 3;  // first try plus two retries, only when the service could not be reached
constexpr long        CONNECT_TIMEOUT = 2;  // seconds
constexpr long        REQUEST_TIMEOUT = 60; // seconds; the service parses and stores the G-code before it answers
constexpr std::chrono::milliseconds BACKOFF[MAX_ATTEMPTS - 1] = {std::chrono::milliseconds(500), std::chrono::milliseconds(1000)};

struct Event
{
    std::string    kind; // route under /events/
    nlohmann::json body;
    // An export is sent only for a file that exists. The first existing candidate becomes gcode_path; when none
    // exists the event is sent as a plain slice of fallback_gcode instead, so the Journal still gets its row.
    std::vector<std::string> export_candidates;
    std::string              fallback_gcode;
};

// Disk checks run here, on the worker, so the UI thread never touches the file system for this feature.
void resolve_paths(Event& event)
{
    if (event.kind != "slice" && event.kind != "export")
        return;
    boost::system::error_code ec;
    if (event.body.contains("project_path") && !fs::is_regular_file(fs::path(event.body["project_path"].get<std::string>()), ec))
        event.body.erase("project_path"); // the project name points at a file that was never saved
    if (event.kind != "export")
        return;
    for (const std::string& candidate : event.export_candidates) {
        if (!candidate.empty() && fs::is_regular_file(fs::path(candidate), ec)) {
            event.body["gcode_path"] = candidate;
            return;
        }
    }
    event.kind               = "slice";
    event.body["trigger"]    = "slice";
    event.body["gcode_path"] = event.fallback_gcode;
}

// One worker thread, started on the first event and joined by shutdown(). Http::perform() would detach a thread per
// request that can outlive the app; perform_sync() on a thread we own can be cancelled and joined instead.
class Queue
{
public:
    static Queue& instance()
    {
        static Queue queue;
        return queue;
    }

    void push(Event event)
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        if (m_closed)
            return;
        if (m_events.size() >= MAX_QUEUED)
            m_events.pop_front();
        m_events.push_back(std::move(event));
        if (!m_worker.joinable())
            m_worker = std::thread([this]() { run(); });
        m_wake.notify_one();
    }

    void close()
    {
        {
            std::lock_guard<std::mutex> lock(m_mutex);
            m_closed = true;
            m_events.clear();
        }
        m_cancel = true; // aborts a request in flight at its next progress callback
        m_wake.notify_all();
        if (m_worker.joinable() && m_worker.get_id() != std::this_thread::get_id())
            m_worker.join();
    }

    Queue(const Queue&)            = delete;
    Queue& operator=(const Queue&) = delete;

private:
    Queue() = default;
    ~Queue() { close(); } // normally already closed by Service::stop()

    void run()
    {
        for (;;) {
            Event event;
            {
                std::unique_lock<std::mutex> lock(m_mutex);
                m_wake.wait(lock, [this]() { return m_closed || !m_events.empty(); });
                if (m_closed)
                    return;
                event = std::move(m_events.front());
                m_events.pop_front();
            }
            resolve_paths(event);
            deliver(event.kind, event.body.dump());
        }
    }

    // False once closed: the wait ends early and the event is abandoned.
    bool sleep(std::chrono::milliseconds duration)
    {
        std::unique_lock<std::mutex> lock(m_mutex);
        return !m_wake.wait_for(lock, duration, [this]() { return m_closed; });
    }

    void deliver(const std::string& kind, const std::string& body)
    {
        for (int attempt = 0; attempt < MAX_ATTEMPTS; ++attempt) {
            if (attempt > 0 && !sleep(BACKOFF[attempt - 1]))
                return;
            // Read fresh on every attempt: the service may have stopped meanwhile.
            Service& service = Service::instance();
            if (service.state() != Service::State::Ready)
                return;
            const std::string base = service.base_url();
            if (base.empty())
                return;

            bool        retry = false;
            std::string failure;
            Http::post(base + "/events/" + kind)
                .header("Authorization", "Bearer " + service.token())
                .header("Content-Type", "application/json")
                .timeout_connect(CONNECT_TIMEOUT)
                .timeout_max(REQUEST_TIMEOUT)
                .set_post_body(body)
                .on_progress([this](Http::Progress, bool& cancel) {
                    if (m_cancel)
                        cancel = true;
                })
                .on_error([&retry, &failure](std::string, std::string error, unsigned status) {
                    // Retry only when the request cannot have been processed: no connection (curl error 7) or 503.
                    // A timeout is not retried, since the service may have stored the event already.
                    retry   = status == 503 || (status == 0 && error.find("[Error 7]") != std::string::npos);
                    failure = status != 0 ? "HTTP " + std::to_string(status) : error.substr(0, error.find('\n'));
                })
                .perform_sync();

            if (failure.empty() || m_cancel)
                return;
            if (!retry || attempt + 1 == MAX_ATTEMPTS) {
                BOOST_LOG_TRIVIAL(warning) << "orca2: event " << kind << " not delivered: " << failure;
                return;
            }
        }
    }

    std::mutex              m_mutex;
    std::condition_variable m_wake;
    std::deque<Event>       m_events;
    std::thread             m_worker;
    bool                    m_closed{false};
    std::atomic<bool>       m_cancel{false};
};

bool ready() { return enabled() && Service::instance().state() == Service::State::Ready; }

// Fields shared by the slice and export events.
nlohmann::json plate_body(Plater& plater, PartPlate& plate)
{
    nlohmann::json body;
    body["plate_index"] = plate.get_index();
    body["model_name"]  = into_u8(plater.get_project_name());
    const std::string project_path = into_u8(plater.get_project_filename(".3mf"));
    if (!project_path.empty())
        body["project_path"] = project_path;
    return body;
}

} // namespace

void slice_finished(Plater& plater, PartPlate& plate, bool exported, const std::string& export_path)
{
    if (!ready())
        return;
    Event event;
    event.body              = plate_body(plater, plate);
    const std::string gcode = plate.get_tmp_gcode_path();
    // Export G-code to a file passes through here too. A .3mf "export path" is left over from exporting a sliced
    // project file (that path never resets the exporting state), so such a pass is a plain slice.
    if (exported && !export_path.empty() && !boost::iends_with(export_path, ".3mf")) {
        event.kind = "export";
        // finalize_gcode() writes to the user's path with the print statistics placeholders applied; try that first,
        // then the path as picked.
        if (const Print* print = plate.fff_print())
            event.export_candidates.push_back(print->print_statistics().finalize_output_path(export_path));
        event.export_candidates.push_back(export_path);
        event.fallback_gcode = gcode;
    } else {
        event.kind               = "slice";
        event.body["trigger"]    = "slice";
        event.body["gcode_path"] = gcode;
    }
    Queue::instance().push(std::move(event));
}

void project_saved(const std::string& project_path)
{
    if (!ready() || project_path.empty())
        return;
    Event event;
    event.kind                 = "project_saved";
    event.body["project_path"] = project_path;
    Queue::instance().push(std::move(event));
}

namespace {

void upload(bool finished, const std::string& gcode_path, const std::string& upload_name)
{
    if (!ready())
        return;
    Event event;
    event.kind               = "upload";
    event.body["phase"]      = finished ? "finished" : "started";
    event.body["gcode_path"] = gcode_path;
    // Print state events match on the base name the printer stores the file under. Split by hand: the name is UTF-8.
    const std::size_t slash   = upload_name.find_last_of("/\\");
    event.body["upload_name"] = slash == std::string::npos ? upload_name : upload_name.substr(slash + 1);
    if (finished)
        event.body["ok"] = true; // the dialog reports only success; a cancelled or failed send sends no "finished"
    Queue::instance().push(std::move(event));
}

} // namespace

void upload_started(const std::string& gcode_path, const std::string& upload_name) { upload(false, gcode_path, upload_name); }

void upload_finished(const std::string& gcode_path, const std::string& upload_name) { upload(true, gcode_path, upload_name); }

void shutdown()
{
    if (!enabled())
        return;
    Queue::instance().close();
}

}}}} // namespace Slic3r::GUI::Orca2::Events
