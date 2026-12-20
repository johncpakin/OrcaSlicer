#include "Orca2Bridge.hpp"

#include "Orca2Page.hpp"
#include "Orca2Service.hpp"

#include "slic3r/GUI/GUI.hpp"
#include "slic3r/GUI/GUI_App.hpp"
#include "slic3r/GUI/I18N.hpp"
#include "slic3r/GUI/MainFrame.hpp"
#include "slic3r/GUI/Plater.hpp"
#include "slic3r/Utils/Http.hpp"

#include "libslic3r/AppConfig.hpp"
#include "libslic3r/Model.hpp"

#include "nlohmann/json.hpp"

#include <algorithm>
#include <cctype>
#include <ios>
#include <memory>
#include <set>
#include <vector>

#include <boost/algorithm/string/case_conv.hpp>
#include <boost/algorithm/string/predicate.hpp>
#include <boost/filesystem/operations.hpp>
#include <boost/filesystem/path.hpp>
#include <boost/log/trivial.hpp>
#include <boost/nowide/fstream.hpp>

#include <wx/arrstr.h>
#include <wx/utils.h>

namespace Slic3r { namespace GUI { namespace Orca2 {

namespace {

namespace fs = boost::filesystem;
using json   = nlohmann::json;

// Actions that change application state. Each must carry the nonce of the document that sent it.
const std::set<std::string> STATEFUL_ACTIONS = {"apply_settings", "slice", "open_in_plater"};

// The part metadata (GET /api/v1/parts/<id>) and the largest part file fetched for Prepare. Both are held in memory:
// Slic3r::Http has no way to write a response straight to a file.
constexpr size_t MAX_PART_INFO_BYTES = size_t(1) << 20;
constexpr size_t MAX_PART_BYTES      = size_t(512) << 20;

std::string string_field(const json& object, const char* key)
{
    const auto it = object.find(key);
    return it != object.end() && it->is_string() ? it->get<std::string>() : std::string();
}

bool is_digits(const std::string& text)
{
    return !text.empty() && text.size() <= 18 && std::all_of(text.begin(), text.end(), [](char c) { return c >= '0' && c <= '9'; });
}

void select_tab(const std::string& tab)
{
    MainFrame* frame = wxGetApp().mainframe;
    if (frame == nullptr)
        return;
    // Our own pages are found by pointer, never by a tab position. "prepare" is the plater.
    wxPanel* target = tab == "prepare" ? static_cast<wxPanel*>(wxGetApp().plater()) : Orca2Page::find(tab);
    if (target == nullptr) {
        BOOST_LOG_TRIVIAL(warning) << "orca2: select_tab: no tab \"" << tab << "\"";
        return;
    }
    frame->select_tab(target);
}

// The stored file of one part version, as needed to fetch it and save it under a name the plater can load.
struct PartFile
{
    std::string sha;
    std::string name;
};

// A file name with one of the extensions the plater loads, built from what the service stored; empty if there is none.
std::string loadable_file_name(const std::string& stored_name, const std::string& format)
{
    static const std::set<std::string> loadable = {".3mf", ".stl", ".step", ".stp", ".obj"};

    const fs::path stored = fs::path(stored_name).filename();
    std::string    stem   = stored.stem().string();
    std::string    ext    = boost::to_lower_copy(stored.extension().string());
    if (loadable.count(ext) == 0)
        ext = "." + boost::to_lower_copy(format);
    if (loadable.count(ext) == 0)
        return {};
    for (char& c : stem)
        if (static_cast<unsigned char>(c) < 0x20 || std::string("<>:\"/\\|?*").find(c) != std::string::npos)
            c = '_';
    if (stem.empty() || stem == "." || stem == "..")
        stem = "part";
    return stem + ext;
}

// Finds version_no in the body of GET /api/v1/parts/<id>.
bool find_version(const std::string& body, long long version_no, PartFile& out)
{
    const json part = json::parse(body, nullptr, false);
    if (!part.is_object())
        return false;
    const auto versions = part.find("versions");
    if (versions == part.end() || !versions->is_array())
        return false;
    for (const json& version : *versions) {
        if (!version.is_object())
            continue;
        const auto number = version.find("version_no");
        if (number == version.end() || !number->is_number_integer() || number->get<long long>() != version_no)
            continue;
        out.sha  = string_field(version, "blob_sha256");
        out.name = loadable_file_name(string_field(version, "file_name"), string_field(version, "format"));
        return out.sha.size() == 64 &&
               std::all_of(out.sha.begin(), out.sha.end(), [](char c) { return std::isxdigit(static_cast<unsigned char>(c)) != 0; }) &&
               !out.name.empty();
    }
    return false;
}

// Saves the download in a folder of its own under <data_dir>/orca2/open (owner-only on POSIX), so no other user can
// read or replace it and no earlier download is ever overwritten. The service empties that folder when it starts.
bool write_part_file(const PartFile& part, const std::string& bytes, fs::path& out)
{
    boost::system::error_code ec;
    const fs::path            root(open_dir());
    fs::create_directories(root, ec);
    if (ec)
        return false;
#ifndef _WIN32
    fs::permissions(root, fs::owner_all, ec);
    if (ec)
        return false;
#endif
    fs::path dir;
    for (int attempt = 0; attempt < 8 && dir.empty(); ++attempt) {
        const fs::path candidate = root / random_hex(8);
        if (fs::create_directory(candidate, ec) && !ec)
            dir = candidate;
    }
    if (dir.empty())
        return false;
#ifndef _WIN32
    fs::permissions(dir, fs::owner_all, ec);
    if (ec)
        return false;
#endif
    out = dir / part.name;
    boost::nowide::ofstream file(out.string(), std::ios::binary | std::ios::trunc);
    file.write(bytes.data(), std::streamsize(bytes.size()));
    file.close();
    return !file.fail();
}

// UI thread. Shows Prepare and loads the downloaded copy. The copy must never become the project file: a .3mf opens
// as an untitled project named after the part (no folder, so Save asks where to save it and nothing points at the
// private copy, not even the recent-projects list), or is imported as geometry when the user's preference is to load
// geometry only. Other formats are imported as geometry, as when dropped on the window. Silence keeps the private
// folder out of the remembered import/config folders.
void load_into_plater(const fs::path& file, const std::string& mode)
{
    GUI_App&   app    = wxGetApp();
    MainFrame* frame  = app.mainframe;
    Plater*    plater = app.plater();
    if (frame == nullptr || plater == nullptr || app.is_recreating_gui())
        return;

    const bool is_3mf = boost::iequals(file.extension().string(), ".3mf");

    // Opt-in full 3MF project load: replaces project and presets with what is inside the 3MF.
    if (mode == "project" && is_3mf) {
        if (!plater->only_gcode_mode()) {
            frame->select_tab(size_t(MainFrame::tp3DEditor));
            plater->select_view_3D("3D");
        }
        if (!app.can_load_project())
            return;
        // Whether the load replaced the model: the user may cancel at the "save the current project?" question.
        std::vector<ObjectID> before;
        for (const ModelObject* object : plater->model().objects)
            before.push_back(object->id());
        // "<silence>": loads model and settings without making this file the project file (Plater::load_project).
        plater->load_project(from_path(file), "<silence>");
        const auto& after  = plater->model().objects;
        const bool  loaded = !after.empty() && std::none_of(after.begin(), after.end(), [&before](const ModelObject* object) {
            return std::find(before.begin(), before.end(), object->id()) != before.end();
        });
        if (loaded)
            plater->set_project_filename(from_path(file.filename())); // a bare name: no folder, so untitled on disk
        return;
    }

    // Fresh plate keeping the user's current printer and presets, then import geometry only.
    if (mode == "new_plate") {
        if (plater->new_project(false, false, from_path(file.stem())) == wxID_CANCEL)
            return;
    }

    // Default ("add"): import geometry onto the current plate (identical to Cmd/Ctrl+I).
    if (!plater->only_gcode_mode()) {
        frame->select_tab(size_t(MainFrame::tp3DEditor));
        plater->select_view_3D("3D");
    }
    plater->add_model(false, file.string());
}

enum class Outcome { Loaded, Failed, TooLarge };

} // namespace

Bridge::Bridge(Orca2Page& page) : m_page(page), m_opening(std::make_shared<std::atomic<bool>>(false)) {}

bool Bridge::open_external(const std::string& url)
{
    const bool web_link = boost::istarts_with(url, "http://") || boost::istarts_with(url, "https://");
    const bool clean    = std::none_of(url.begin(), url.end(),
                                       [](char c) { return static_cast<unsigned char>(c) <= 0x20 || c == '"' || c == 0x7f; });
    if (!web_link || !clean) {
        BOOST_LOG_TRIVIAL(warning) << "orca2: open_external refused";
        return false;
    }
    return wxLaunchDefaultBrowser(from_u8(url));
}

void Bridge::handle(const std::string& raw)
{
    const json envelope = json::parse(raw, nullptr, false);
    if (!envelope.is_object() || string_field(envelope, "channel") != "orca")
        return;
    const auto message = envelope.find("data");
    if (message == envelope.end() || !message->is_object())
        return;

    const std::string kind = string_field(*message, "kind");
    const auto        body = message->find("data");
    const json        data = body != message->end() && body->is_object() ? *body : json::object();

    if (kind == "hello") {
        hello();
        return;
    }

    if (STATEFUL_ACTIONS.count(kind) != 0 && (m_nonce.empty() || string_field(*message, "nonce") != m_nonce)) {
        BOOST_LOG_TRIVIAL(warning) << "orca2: page " << m_page.page_id() << " rejected " << kind << ": missing or stale nonce";
        return;
    }

    if (kind == "select_tab") {
        select_tab(string_field(data, "tab"));
    } else if (kind == "open_external") {
        open_external(string_field(data, "url"));
    } else if (kind == "open_in_plater") {
        // The web contract types partId as a string; it is the service's integer part id.
        const auto  id      = data.find("partId");
        const auto  version = data.find("versionNo");
        std::string part_id = id == data.end()        ? std::string() :
                              id->is_number_integer() ? std::to_string(id->get<long long>()) :
                                                        string_field(data, "partId");
        if (!is_digits(part_id) || version == data.end() || !version->is_number_integer()) {
            BOOST_LOG_TRIVIAL(warning) << "orca2: open_in_plater: bad arguments";
            return;
        }
        const std::string mode = string_field(data, "mode");
        open_in_plater(part_id, version->get<long long>(), mode.empty() ? "add" : mode);
    } else {
        BOOST_LOG_TRIVIAL(info) << "orca2: page " << m_page.page_id() << " sent unsupported action \"" << kind << "\"";
    }
}

void Bridge::new_document() { m_nonce = random_hex(24); }

void Bridge::hello()
{
    Service& service = Service::instance();
    if (service.state() != Service::State::Ready)
        return;

    // The nonce belongs to the document load and is minted when it starts (new_document); a hello, which the page
    // may send more than once, only reports it. Minted here only if no load was seen at all.
    if (m_nonce.empty())
        new_document();

    // Only what this host really does. The page hides whatever is false.
    json capabilities;
    capabilities["openInSlicer"] = true;
    capabilities["selectTab"]    = true;
    capabilities["presetWrite"]  = false;
    capabilities["designTab"]    = false;

    // No token: the page has it from the boot URL fragment, and repeating it here would only widen where it travels.
    json session;
    session["orca2dUrl"]    = service.base_url();
    session["nonce"]        = m_nonce;
    session["capabilities"] = std::move(capabilities);
    session["page"]         = m_page.page_id();

    json event;
    event["kind"] = "session";
    event["data"] = std::move(session);
    m_page.post(event.dump());
}

void Bridge::open_in_plater(const std::string& part_id, long long version_no, const std::string& mode)
{
    Service& service = Service::instance();
    if (service.state() != Service::State::Ready)
        return;
    // One at a time: a second request while a part is on its way is ignored.
    if (m_opening->exchange(true))
        return;

    const std::string base = service.base_url();
    const std::string auth = "Bearer " + service.token();
    // Weak: the finish step only reports to a page that still exists.
    const std::weak_ptr<std::atomic<bool>> opening = m_opening;

    // Called from the worker thread with the saved file, or an empty path on failure. Nothing below touches this
    // Bridge or its page, which may be gone by the time the request ends.
    auto finish = [opening, mode](Outcome outcome, fs::path file) {
        wxGetApp().CallAfter([opening, mode, outcome, file] {
            const auto page_flag = opening.lock();
            if (page_flag)
                page_flag->store(false);
            GUI_App& app = wxGetApp();
            // Nothing is shown or loaded while the application is closing or rebuilding its windows; an error is
            // reported only to a page that still exists.
            if (!GUI_App::m_app_alive.load() || app.mainframe == nullptr || app.mainframe->IsBeingDeleted() || app.is_recreating_gui() ||
                Service::instance().state() == Service::State::Off)
                return;
            if (outcome == Outcome::Loaded)
                load_into_plater(file, mode);
            else if (page_flag)
                show_error(app.mainframe, outcome == Outcome::TooLarge ? _L("The part is larger than 512 MB and cannot be opened in Prepare.") :
                                                                         _L("The part could not be opened in Prepare."));
        });
    };

    // The service keeps files by content hash, so: look the version up, download that file, load the copy.
    Http::get(base + "/api/v1/parts/" + part_id)
        .header("Authorization", auth)
        .timeout_connect(5)
        .timeout_max(30)
        .size_limit(MAX_PART_INFO_BYTES)
        .on_error([finish, part_id](std::string, std::string error, unsigned status) {
            BOOST_LOG_TRIVIAL(error) << "orca2: open_in_plater: part " << part_id << " lookup failed: " << error << " (" << status << ")";
            finish(Outcome::Failed, {});
        })
        .on_complete([finish, base, auth, part_id, version_no](std::string body, unsigned) {
            PartFile part;
            if (!find_version(body, version_no, part)) {
                BOOST_LOG_TRIVIAL(error) << "orca2: open_in_plater: part " << part_id << " has no loadable version " << version_no;
                finish(Outcome::Failed, {});
                return;
            }
            // Already on a worker thread, so the download runs in place.
            Http::get(base + "/api/v1/blobs/" + part.sha)
                .header("Authorization", auth)
                .timeout_connect(5)
                .timeout_max(300)
                .size_limit(MAX_PART_BYTES)
                .on_error([finish](std::string, std::string error, unsigned status) {
                    BOOST_LOG_TRIVIAL(error) << "orca2: open_in_plater: download failed: " << error << " (" << status << ")";
                    // Http reports a body over size_limit as a write error with this text and status 0.
                    const bool too_large = status == 0 && error.find("size exceeded limit") != std::string::npos;
                    finish(too_large ? Outcome::TooLarge : Outcome::Failed, {});
                })
                .on_complete([finish, part](std::string bytes, unsigned) {
                    fs::path file;
                    if (bytes.empty() || !write_part_file(part, bytes, file)) {
                        BOOST_LOG_TRIVIAL(error) << "orca2: open_in_plater: could not save " << part.name;
                        finish(Outcome::Failed, {});
                        return;
                    }
                    finish(Outcome::Loaded, file);
                })
                .perform_sync();
        })
        .perform();
}

}}} // namespace Slic3r::GUI::Orca2
