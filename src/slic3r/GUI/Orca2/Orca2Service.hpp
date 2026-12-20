#pragma once

// Launcher for the optional local helper service (orca2d) that backs the
// Library, Device and Journal tabs. Everything here is inert unless the
// "enable_orca2" preference is set to "true" (missing key = off).

#include <cstddef>
#include <functional>
#include <memory>
#include <string>

namespace Slic3r { namespace GUI { namespace Orca2 {

// app_config "app" section key "enable_orca2" == "true"; missing = false.
// Read once per launch and cached, since changing it needs a restart.
bool enabled();

// `bytes` random bytes as lowercase hex (2 * bytes characters, URL-safe). Used for the session token and the
// bridge nonce.
std::string random_hex(std::size_t bytes);

// <data_dir>/orca2/open as UTF-8: private per-request folders for parts opened in Prepare. Emptied when the
// service starts.
std::string open_dir();

class Service
{
public:
    static Service& instance();

    // No-op unless enabled() and this process is the editor (not the G-code viewer); non-blocking; idempotent.
    // Only one helper runs per data folder: a second Snapmaker Orca process on the same folder settles as Failed
    // with held_elsewhere() true.
    void start();
    // Terminate + wait, release the data folder; idempotent; safe if never started. Also ends Journal event
    // delivery for the rest of the session, so call it only when the application shuts down.
    void stop();
    // stop() + start() for a failed or dead helper. Journal events keep flowing to the new instance.
    void restart();

    enum class State { Off, Starting, Ready, Failed };
    State       state() const;
    std::string base_url() const; // "http://127.0.0.1:<port>", empty until Ready
    std::string token() const;
    std::string error() const; // reason when Failed, for the log (English)
    // Failed because another Snapmaker Orca process runs the helper for the same data folder.
    bool held_elsewhere() const;
    // Whether the helper process is still running. Only meaningful when Ready (false otherwise). Reaps a child
    // that has exited.
    bool child_alive() const;

    // Runs cb on the UI thread once the state is Ready or Failed; immediately (via CallAfter) if already there.
    void when_settled(std::function<void()> cb);

    Service(const Service&)            = delete;
    Service& operator=(const Service&) = delete;

private:
    Service();
    ~Service();

    void stop_helper();

    struct Impl;
    std::unique_ptr<Impl> m_impl;
};

}}} // namespace Slic3r::GUI::Orca2
