#pragma once

// Host side of the window.orca contract spoken by the Library / Device / Journal pages. This is the whole command
// surface those pages have: they are never routed to SSWCP or GUI_App::handle_web_request.
//
//   page -> host   hello                      answered with a `session` event carrying the nonce of the current
//                                             document load (minted by new_document(), not by hello)
//                  select_tab {tab}           one of our pages by id, or "prepare"
//                  open_external {url}        http/https only, in the system browser
//                  open_in_plater {partId, versionNo, mode?}  needs the current nonce
//                                             mode: "add" (default, geometry onto current plate, like Cmd+I),
//                                                   "new_plate" (fresh project keeping your presets + geometry),
//                                                   "project" (full 3MF project with its embedded settings)
//   host -> page   session {orca2dUrl, nonce, capabilities, page}; the token is not repeated here, the page has it
//                  from the boot URL fragment
//
// Any other action is ignored and logged; state-changing ones are rejected first when the nonce is missing or stale.

#include <atomic>
#include <memory>
#include <string>

namespace Slic3r { namespace GUI { namespace Orca2 {

class Orca2Page;

class Bridge
{
public:
    explicit Bridge(Orca2Page& page);

    // One message from the page: the JSON text the window.orca shim hands to window.wx.postMessage.
    // Call on the UI thread.
    void handle(const std::string& raw);

    // A new top-level document of the service is being loaded: mint its nonce, so the previous one stops working.
    void new_document();

    // Opens an http or https link in the system browser and refuses anything else. Returns whether it was opened.
    static bool open_external(const std::string& url);

private:
    void hello();
    void open_in_plater(const std::string& part_id, long long version_no, const std::string& mode);

    Orca2Page&  m_page;
    std::string m_nonce; // of the page's current document; empty until its first load starts
    // True while a part is being fetched for Prepare. Shared with the worker, which may outlive the page.
    std::shared_ptr<std::atomic<bool>> m_opening;
};

}}} // namespace Slic3r::GUI::Orca2
