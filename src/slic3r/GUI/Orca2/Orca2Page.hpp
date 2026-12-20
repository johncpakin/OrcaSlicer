#pragma once

// One tab of the optional Library / Device / Journal feature: a panel hosting a single web view that shows a page
// served by the local helper service (see Orca2Service.hpp). Nothing here is created unless Orca2::enabled().

#include "Orca2Service.hpp"

#include <memory>
#include <string>
#include <vector>

#include <wx/panel.h>
#include <wx/string.h>

class Button;
class Label;
class Notebook;
class wxShowEvent;
class wxWebView;
class wxWebViewEvent;

namespace Slic3r { namespace GUI {

class MainFrame;

namespace Orca2 {

class Bridge;

class Orca2Page : public wxPanel
{
public:
    // page_id is the service's page name: "library", "device" or "journal".
    Orca2Page(wxWindow* parent, std::string page_id);
    ~Orca2Page() override;

    const std::string& page_id() const { return m_page_id; }

    // Delivers one host event, a serialised JSON object {kind, data}, to the page's window.orca.onMessage listeners.
    // Text that is not valid JSON is dropped, so nothing but a JSON value can reach the script.
    void post(const std::string& event_json);

    // The live page with this id, or nullptr. Pages leave the list when they are destroyed; while the GUI is rebuilt
    // two pages can share an id for a moment, and the newest one that is not being deleted wins.
    static Orca2Page* find(const std::string& page_id);
    static bool       is_page(const wxWindow* window);

private:
    enum class State {
        Idle,    // never shown: no web view, nothing requested from the service
        Waiting, // web view exists, waiting for the service to settle
        Loading, // the page URL was requested
        Ready,   // the page finished loading
        Failed   // the service failed to start, or the page failed to load
    };

    void on_show(wxShowEvent& evt);
    void on_navigating(wxWebViewEvent& evt);
    void on_new_window(wxWebViewEvent& evt);
    void on_loaded(wxWebViewEvent& evt);
    void on_error(wxWebViewEvent& evt);
    void on_script_message(wxWebViewEvent& evt);

    void start();
    void wait_for_service();
    void on_service_settled();
    void show_status(const wxString& text, bool can_retry);
    void fail(const std::string& reason, bool held_elsewhere = false);
    bool is_service_url(const wxString& url) const;

    // Restarts a service that failed, or that is ready but whose helper has died, and puts every failed page (every
    // page, after a restart) back to waiting so it loads again from the new address.
    static void retry_all();

    std::string m_page_id;
    State       m_state{State::Idle};
    std::string m_origin;   // "http://127.0.0.1:<port>" of the document this page may show; empty until the service is ready
    std::string m_document; // service URL (no fragment) of the current top-level document; empty before the first load

    wxPanel*   m_status{nullptr};
    Label*     m_message{nullptr};
    Button*    m_retry{nullptr};
    wxWebView* m_browser{nullptr};

    std::unique_ptr<Bridge> m_bridge;
    // Expires with the page, so callbacks queued on the service or the event loop can tell it is gone.
    std::shared_ptr<bool> m_alive;
};

// Appends the Library, Device and Journal tabs, and sets the order the tab buttons are drawn in: Home,
// Library, Prepare, Preview, Device, Journal, Project, then the rest. The pages stay appended; only the
// buttons move. The built-in device panel keeps its page but its button is hidden: this Device tab takes that slot.
// Returns an empty list and changes nothing unless enabled().
std::vector<Orca2Page*> add_pages(Notebook* tabpanel);

// For the end of start-up: when the application has just landed on Home, selects the Library tab instead and returns
// true. Any other selected tab (Prepare as the default page, or a file being opened) is left alone. Does nothing
// unless enabled().
bool select_landing_page(MainFrame* frame);

// Where the application sends the user to the built-in device page to look at the printer: selects this feature's
// Device tab instead (its button replaces the built-in one) and returns true. Returns false and changes nothing unless
// enabled() and the Device tab is in the notebook. UI thread.
bool select_device_page(MainFrame* frame);

// The same for callers of MainFrame::request_select_tab(tpMonitor), and safe from any thread: returns false, queuing
// nothing, unless enabled(); otherwise queues the selection on the event loop, where it falls back to the built-in
// device page (request_select_tab(tpMonitor)) if the Device tab is not there.
bool request_device_page(MainFrame* frame);

// MainFrame::TabPosition values are fixed indices, so tpProject and above can point at one of the appended tabs.
// Returns pos unchanged unless that index holds one of our pages; then the index of the panel the position stands
// for (project for tpProject, calibration for tpCalibration), or wxNOT_FOUND when that panel is not in the notebook.
int resolve_tab_position(Notebook* tabpanel, int pos, const wxWindow* project, const wxWindow* calibration);

} // namespace Orca2
}} // namespace Slic3r::GUI
