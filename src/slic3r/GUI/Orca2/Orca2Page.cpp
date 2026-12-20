#include "Orca2Page.hpp"

#include "Orca2Bridge.hpp"
#include "Orca2Service.hpp"

#include "slic3r/GUI/GUI.hpp"
#include "slic3r/GUI/GUI_App.hpp"
#include "slic3r/GUI/I18N.hpp"
#include "slic3r/GUI/MainFrame.hpp"
#include "slic3r/GUI/Monitor.hpp"
#include "slic3r/GUI/Notebook.hpp"
#include "slic3r/GUI/Plater.hpp"
#include "slic3r/GUI/PrinterWebView.hpp"
#include "slic3r/GUI/Project.hpp"
#include "slic3r/GUI/WebViewDialog.hpp"
#include "slic3r/GUI/Widgets/Button.hpp"
#include "slic3r/GUI/Widgets/Label.hpp"
#include "slic3r/GUI/Widgets/StateColor.hpp"
#include "slic3r/GUI/Widgets/WebView.hpp"
#include "slic3r/GUI/format.hpp"
#include "slic3r/Utils/Http.hpp"

#include "nlohmann/json.hpp"

#include <algorithm>
#include <utility>

#include <boost/log/trivial.hpp>

#include <wx/event.h>
#include <wx/sizer.h>
#include <wx/webview.h>

namespace Slic3r { namespace GUI { namespace Orca2 {

namespace {

// The page-side half of the bridge: window.orca.postMessage(data) reaches Orca2Page::on_script_message through the
// "wx" script message handler that WebView::CreateWebView installs, and Orca2Page::post() answers through
// window.__orcaDispatch. Top frame only, and safe to run twice.
constexpr char BRIDGE_JS[] = R"JS(
(function () {
  if (window.top !== window.self) return;
  if (window.orca) return;
  var handlers = [];
  function deliver(payload, attempts) {
    try {
      if (window.wx && typeof window.wx.postMessage === 'function') {
        window.wx.postMessage(payload);
        return;
      }
    } catch (e) { /* retry while the native handler is being registered */ }
    if (attempts < 100)
      window.setTimeout(function () { deliver(payload, attempts + 1); }, 25);
  }
  function send(data) {
    deliver(JSON.stringify({
      channel: 'orca', kind: 'message', data: (data === undefined ? null : data)
    }), 0);
  }
  window.orca = {
    postMessage: function (data) { send(data); },
    onMessage: function (callback) {
      if (typeof callback === 'function') handlers.push(callback);
    }
  };
  window.__orcaDispatch = function (payload) {
    var data = payload ? payload.data : null;
    for (var i = 0; i < handlers.length; i++) {
      try { handlers[i](data); } catch (e) {}
    }
  };
})();
)JS";

// Larger messages than this are not part of the page contract.
constexpr size_t MAX_MESSAGE_BYTES = 64 * 1024;

std::vector<Orca2Page*>& live_pages()
{
    static std::vector<Orca2Page*> pages;
    return pages;
}

bool is_blank(const wxString& url) { return url.empty() || url == "about:blank"; }

// For the log: everything from the first '?' or '#' is dropped, since the page URL carries the session token in its
// fragment. Also applied to error descriptions, which some backends build from the URL.
std::string redact(const std::string& text)
{
    const std::size_t cut = text.find_first_of("?#");
    return cut == std::string::npos ? text : text.substr(0, cut) + "[...]";
}
std::string redact(const wxString& text) { return redact(into_u8(text)); }

std::string without_fragment(const std::string& url) { return url.substr(0, url.find('#')); }

// Where each tab's button is drawn when the feature is on (Notebook::SetTabOrder): lower is further left. The pages
// themselves stay where they are, because the rest of the application addresses them by index. Panels are told apart
// by type, so this holds in both device layouts (MonitorPanel or PrinterWebView) and at every step of a switch
// between them. The plater is in the notebook twice, as Prepare and as Preview; only its index tells which.
int tab_rank(size_t index, wxWindow* page)
{
    // Hidden: the button is not shown. The feature's own Device page takes the Device slot, so the built-in device
    // panel keeps its page (code that addresses it by index still works) but loses its button.
    enum Rank { Hidden = -1, Home, Library, Prepare, Preview, Device, Journal, Project, Other };
    if (Orca2Page::is_page(page)) {
        const std::string& id = static_cast<Orca2Page*>(page)->page_id();
        return id == "library" ? Library : id == "device" ? Device : Journal;
    }
    if (dynamic_cast<WebViewPanel*>(page) != nullptr)
        return Home;
    if (dynamic_cast<Plater*>(page) != nullptr)
        return index == size_t(MainFrame::tpPreview) ? Preview : Prepare;
    if (dynamic_cast<MonitorPanel*>(page) != nullptr || dynamic_cast<PrinterWebView*>(page) != nullptr)
        return Hidden;
    if (dynamic_cast<ProjectPanel*>(page) != nullptr)
        return Project;
    return Other; // Multi-device, Calibration: after everything else, in page order
}

} // namespace

Orca2Page::Orca2Page(wxWindow* parent, std::string page_id)
    : wxPanel(parent, wxID_ANY), m_page_id(std::move(page_id)), m_alive(std::make_shared<bool>(true))
{
    m_status  = new wxPanel(this, wxID_ANY);
    m_message = new Label(m_status, Label::Body_14, _L("Loading"), wxALIGN_CENTRE_HORIZONTAL);

    StateColor retry_bg(std::pair<wxColour, int>(wxColour(0, 137, 123), StateColor::Pressed),
                        std::pair<wxColour, int>(wxColour(38, 166, 154), StateColor::Hovered),
                        std::pair<wxColour, int>(wxColour(0, 150, 136), StateColor::Normal));
    m_retry = new Button(m_status, _L("Retry"));
    m_retry->SetBackgroundColor(retry_bg);
    m_retry->SetBorderColor(retry_bg);
    m_retry->SetTextColor(wxColour("#FFFFFE"));
    m_retry->SetMinSize(wxSize(FromDIP(80), FromDIP(28)));
    m_retry->SetCornerRadius(FromDIP(12));
    m_retry->Bind(wxEVT_BUTTON, [](wxCommandEvent&) { Orca2Page::retry_all(); });

    auto* status_sizer = new wxBoxSizer(wxVERTICAL);
    status_sizer->AddStretchSpacer(1);
    status_sizer->Add(m_message, 0, wxALIGN_CENTER_HORIZONTAL | wxALL, FromDIP(16));
    status_sizer->Add(m_retry, 0, wxALIGN_CENTER_HORIZONTAL);
    status_sizer->AddStretchSpacer(1);
    m_status->SetSizer(status_sizer);

    auto* sizer = new wxBoxSizer(wxVERTICAL);
    sizer->Add(m_status, 1, wxEXPAND);
    SetSizer(sizer);
    show_status(_L("Loading"), false);

    // The web view is only created the first time the tab is opened.
    Bind(wxEVT_SHOW, &Orca2Page::on_show, this);

    live_pages().push_back(this);
}

Orca2Page::~Orca2Page()
{
    SetEvtHandlerEnabled(false);
    m_alive.reset();
    m_bridge.reset();
    auto& pages = live_pages();
    pages.erase(std::remove(pages.begin(), pages.end(), this), pages.end());
}

Orca2Page* Orca2Page::find(const std::string& page_id)
{
    // Newest first: pages are appended as they are created, and a GUI rebuild creates the new set before the old one
    // is destroyed.
    const auto& pages = live_pages();
    for (auto it = pages.rbegin(); it != pages.rend(); ++it)
        if ((*it)->m_page_id == page_id && !(*it)->IsBeingDeleted())
            return *it;
    return nullptr;
}

bool Orca2Page::is_page(const wxWindow* window)
{
    const auto& pages = live_pages();
    return std::any_of(pages.begin(), pages.end(), [window](const Orca2Page* page) { return page == window; });
}

void Orca2Page::post(const std::string& event_json)
{
    if (m_browser == nullptr || (m_state != State::Loading && m_state != State::Ready))
        return;
    nlohmann::json event = nlohmann::json::parse(event_json, nullptr, false);
    if (!event.is_object())
        return;
    nlohmann::json envelope;
    envelope["data"] = std::move(event);
    // Dumped with every non-ASCII character escaped, so the text is a valid script expression whatever it contains.
    const std::string script = "window.__orcaDispatch && window.__orcaDispatch(" +
                               envelope.dump(-1, ' ', true, nlohmann::json::error_handler_t::replace) + ");";
    WebView::RunScript(m_browser, wxString::FromUTF8(script.c_str()));
}

void Orca2Page::on_show(wxShowEvent& evt)
{
    evt.Skip();
    if (evt.GetEventObject() != this || !evt.IsShown() || m_state != State::Idle)
        return;
    std::weak_ptr<bool> alive = m_alive;
    CallAfter([this, alive] {
        if (!alive.expired() && IsShown())
            start();
    });
}

void Orca2Page::start()
{
    if (m_state != State::Idle)
        return;

    m_browser = WebView::CreateWebView(this, "");
    m_browser->Hide();
    // Installed at document start, so window.orca exists before the page's own scripts look for it.
    m_browser->AddUserScript(wxString::FromUTF8(BRIDGE_JS));
    GetSizer()->Add(m_browser, 1, wxEXPAND);

    // Bound on the panel, not the web view, so the web view's own load tracking still sees LOADED and ERROR.
    const int id = m_browser->GetId();
    Bind(wxEVT_WEBVIEW_NAVIGATING, &Orca2Page::on_navigating, this, id);
    Bind(wxEVT_WEBVIEW_NEWWINDOW, &Orca2Page::on_new_window, this, id);
    Bind(wxEVT_WEBVIEW_LOADED, &Orca2Page::on_loaded, this, id);
    Bind(wxEVT_WEBVIEW_ERROR, &Orca2Page::on_error, this, id);
    Bind(wxEVT_WEBVIEW_SCRIPT_MESSAGE_RECEIVED, &Orca2Page::on_script_message, this, id);

    m_bridge = std::make_unique<Bridge>(*this);
    wait_for_service();
}

void Orca2Page::wait_for_service()
{
    m_state = State::Waiting;
    show_status(_L("Loading"), false);
    std::weak_ptr<bool> alive = m_alive;
    Service::instance().when_settled([this, alive] {
        if (!alive.expired())
            on_service_settled();
    });
}

void Orca2Page::on_service_settled()
{
    if (m_state != State::Waiting)
        return;

    Service& service = Service::instance();
    switch (service.state()) {
    case Service::State::Ready: {
        // The one load of this page. The web view drops a second load of the same path while one is in flight
        // (WebView.cpp, RequestLoad), so the URL is never requested again unless this load fails.
        m_origin = service.base_url();
        if (m_origin.empty()) {
            fail(std::string());
            break;
        }
        m_state = State::Loading;
        m_status->Hide();
        m_browser->Show();
        Layout();
        // Not WebView::LoadUrl: that writes the whole URL, session token included, to the application log.
        BOOST_LOG_TRIVIAL(info) << "orca2: page " << m_page_id << " loading from " << m_origin;
        // A new document: its nonce is minted here and again by on_navigating for any later document.
        m_document = without_fragment(m_origin + "/app/");
        if (m_bridge)
            m_bridge->new_document();
        m_browser->LoadURL(from_u8(m_origin + "/app/#page=" + m_page_id + "&token=" + Http::url_encode(service.token())));
        break;
    }
    case Service::State::Failed: fail(service.error(), service.held_elsewhere()); break;
    default: wait_for_service(); break; // restarted since the callback was queued
    }
}

void Orca2Page::show_status(const wxString& text, bool can_retry)
{
    const wxColour background = StateColor::darkModeColorFor(*wxWHITE);
    SetBackgroundColour(background);
    m_status->SetBackgroundColour(background);
    m_message->SetBackgroundColour(background);
    m_message->SetForegroundColour(StateColor::darkModeColorFor(wxColour("#262E30")));
    m_message->SetLabel(text);
    m_message->Wrap(FromDIP(520));
    m_retry->Show(can_retry);
    if (m_browser != nullptr)
        m_browser->Hide();
    m_status->Show();
    m_status->Layout();
    Layout();
}

void Orca2Page::fail(const std::string& reason, bool held_elsewhere)
{
    BOOST_LOG_TRIVIAL(error) << "orca2: page " << m_page_id << " unavailable: " << redact(reason);
    m_state = State::Failed;
    if (held_elsewhere)
        show_status(_L("The Library, Device and Journal tabs are already open in another Snapmaker Orca window."), true);
    else
        show_status(reason.empty() ? _L("Library, Device and Journal are unavailable.") :
                                     format_wxstr(_L("Library, Device and Journal are unavailable: %1%"), reason),
                    true);
}

void Orca2Page::retry_all()
{
    // Only a failed or dead service is restarted: a restart moves it to a new port, so every page that had loaded
    // from the old one loads again once the new one has settled.
    Service&             service   = Service::instance();
    const Service::State state     = service.state();
    const bool           restarted = state == Service::State::Failed || (state == Service::State::Ready && !service.child_alive());
    if (restarted) {
        BOOST_LOG_TRIVIAL(info) << "orca2: restarting the helper service";
        service.restart();
    }
    for (Orca2Page* page : live_pages())
        if (page->m_state == State::Failed || (restarted && (page->m_state == State::Loading || page->m_state == State::Ready)))
            page->wait_for_service();
}

bool Orca2Page::is_service_url(const wxString& url) const
{
    if (m_origin.empty())
        return false;
    const std::string text = into_u8(url);
    if (text.compare(0, m_origin.size(), m_origin) != 0)
        return false;
    if (text.size() == m_origin.size())
        return true;
    // The origin must end here: "http://127.0.0.1:80" is not a prefix match for port 8080 or for a longer host.
    const char next = text[m_origin.size()];
    return next == '/' || next == '?' || next == '#';
}

void Orca2Page::on_navigating(wxWebViewEvent& evt)
{
    const wxString url = evt.GetURL();
    if (is_blank(url))
        return;
    if (is_service_url(url)) {
        // A different document (fragment changes of the current one also pass through here and keep its nonce).
        // The load requested in on_service_settled has minted already.
        const std::string document = without_fragment(into_u8(url));
        if (document != m_document) {
            m_document = document;
            if (m_bridge)
                m_bridge->new_document();
        }
        return;
    }
    evt.Veto();
    BOOST_LOG_TRIVIAL(info) << "orca2: page " << m_page_id << " blocked navigation to " << redact(url);
    if (evt.GetNavigationAction() == wxWEBVIEW_NAV_ACTION_USER)
        Bridge::open_external(into_u8(url));
}

void Orca2Page::on_new_window(wxWebViewEvent& evt)
{
    // No second window is ever created; a link meant for one opens in the system browser, when the user clicked it.
    if (is_service_url(evt.GetURL()))
        return;
    if (evt.GetNavigationAction() != wxWEBVIEW_NAV_ACTION_USER) {
        BOOST_LOG_TRIVIAL(info) << "orca2: page " << m_page_id << " blocked a window opened without a click: " << redact(evt.GetURL());
        return;
    }
    Bridge::open_external(into_u8(evt.GetURL()));
}

void Orca2Page::on_loaded(wxWebViewEvent& evt)
{
    evt.Skip();
    if (!is_service_url(evt.GetURL()))
        return;
    if (m_state == State::Loading)
        m_state = State::Ready;
    // Normally a no-op: the document-start script already ran. Kept for a backend that skipped it.
    WebView::RunScript(m_browser, wxString::FromUTF8(BRIDGE_JS));
}

void Orca2Page::on_error(wxWebViewEvent& evt)
{
    evt.Skip();
    // Only the service's own documents count: an error for anything else (blank, or a navigation that was vetoed)
    // says nothing about the service.
    const wxString url = evt.GetURL();
    if (!is_service_url(url))
        return;
    BOOST_LOG_TRIVIAL(warning) << "orca2: page " << m_page_id << " load error " << evt.GetInt() << " " << redact(evt.GetString()) << " for "
                               << redact(url);
    if ((m_state != State::Loading && m_state != State::Ready) || evt.GetInt() == wxWEBVIEW_NAV_ERR_USER_CANCELLED)
        return;
    // The helper died after it was ready: the same as a failed start, so restart it and load every page again.
    Service& service = Service::instance();
    if (service.state() == Service::State::Ready && !service.child_alive()) {
        // After the web view's callback has returned: the restart hides and reloads this page.
        std::weak_ptr<bool> alive = m_alive;
        CallAfter([alive] {
            if (!alive.expired())
                Orca2Page::retry_all();
        });
        return;
    }
    if (m_state == State::Loading)
        fail(redact(evt.GetString()));
}

void Orca2Page::on_script_message(wxWebViewEvent& evt)
{
    // Not skipped and never passed to SSWCP::handle_web_message or GUI_App::handle_web_request: these pages only
    // reach the actions in Orca2Bridge.
    wxString source = evt.GetURL();
    if (source.empty())
        source = m_browser->GetCurrentURL();
    if (!is_service_url(source)) {
        BOOST_LOG_TRIVIAL(warning) << "orca2: page " << m_page_id << " dropped a message from " << redact(source);
        return;
    }
    std::string message = into_u8(evt.GetString());
    if (message.size() > MAX_MESSAGE_BYTES)
        return;
    // Handled after the web view's callback has returned: an action may hide or reload this page.
    std::weak_ptr<bool> alive = m_alive;
    CallAfter([this, alive, message = std::move(message)] {
        if (!alive.expired() && m_bridge)
            m_bridge->handle(message);
    });
}

std::vector<Orca2Page*> add_pages(Notebook* tabpanel)
{
    std::vector<Orca2Page*> pages;
    if (tabpanel == nullptr || !enabled() || !wxGetApp().is_editor())
        return pages;

    struct Tab
    {
        const char* id;
        wxString    title;
        const char* icon;
    };
    const Tab tabs[] = {
        {"library", _L("Library"), "tab_multi_active"},
        {"device", _L("Device"), "tab_monitor_active"},
        {"journal", _L("Journal"), "tab_auxiliary_active"},
    };
    for (const Tab& tab : tabs) {
        auto* page = new Orca2Page(tabpanel, tab.id);
        page->Hide();
        tabpanel->AddPage(page, tab.title, std::string(tab.icon), std::string(tab.icon), false);
        pages.push_back(page);
    }
    tabpanel->SetTabOrder(&tab_rank);
    return pages;
}

bool select_landing_page(MainFrame* frame)
{
    if (frame == nullptr || frame->m_tabpanel == nullptr || !enabled())
        return false;
    Orca2Page* library = Orca2Page::find("library");
    if (library == nullptr || frame->m_tabpanel->FindPage(library) == wxNOT_FOUND || frame->m_tabpanel->GetSelection() != MainFrame::tpHome)
        return false;
    frame->select_tab(library);
    return true;
}

bool select_device_page(MainFrame* frame)
{
    if (frame == nullptr || frame->m_tabpanel == nullptr || !enabled())
        return false;
    Orca2Page* device = Orca2Page::find("device");
    if (device == nullptr || frame->m_tabpanel->FindPage(device) == wxNOT_FOUND)
        return false;
    frame->select_tab(device);
    return true;
}

bool request_device_page(MainFrame* frame)
{
    // enabled() was first read on the UI thread at start-up, so this is only a read of the cached answer.
    if (frame == nullptr || !enabled())
        return false;
    // Queued on the frame: pending calls are dropped if it is destroyed first.
    frame->CallAfter([frame] {
        if (!select_device_page(frame))
            frame->request_select_tab(MainFrame::TabPosition::tpMonitor);
    });
    return true;
}

int resolve_tab_position(Notebook* tabpanel, int pos, const wxWindow* project, const wxWindow* calibration)
{
    if (tabpanel == nullptr || pos < 0 || size_t(pos) >= tabpanel->GetPageCount() || !Orca2Page::is_page(tabpanel->GetPage(size_t(pos))))
        return pos;
    const wxWindow* target = pos == MainFrame::tpProject ? project : pos == MainFrame::tpCalibration ? calibration : nullptr;
    return target != nullptr ? tabpanel->FindPage(target) : wxNOT_FOUND;
}

}}} // namespace Slic3r::GUI::Orca2
