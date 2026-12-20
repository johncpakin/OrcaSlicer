#include "Orca2DeviceSync.hpp"

#include "Orca2Page.hpp"
#include "Orca2Service.hpp"

#include "libslic3r/PresetBundle.hpp"
#include "slic3r/GUI/GUI_App.hpp"
#include "slic3r/GUI/MainFrame.hpp"
#include "slic3r/GUI/Plater.hpp"
#include "slic3r/Utils/GatewayDevice.hpp"
#include "slic3r/Utils/Http.hpp"

#include <nlohmann/json.hpp>

#include <boost/log/trivial.hpp>

#include <utility>

namespace Slic3r { namespace GUI { namespace Orca2 {

namespace {

constexpr long CONNECT_TIMEOUT = 1; // seconds; the service is on this machine
constexpr long REQUEST_TIMEOUT = 3; // seconds; the service asks each printer for its state before it answers

// What apply_sync_slots() last put in the preset bundle. UI thread only.
bool                            g_applied = false;
std::vector<ConnectMachineInfo> g_applied_slots;

void refresh_slots_ui()
{
    if (!GUI_App::m_app_alive.load())
        return;
    wxGetApp().load_current_presets();
    if (wxGetApp().mainframe != nullptr && wxGetApp().mainframe->plater() != nullptr)
        wxGetApp().mainframe->plater()->sidebar().update_all_preset_comboboxes(false);
}

} // namespace

bool can_sync_from_device_page() { return enabled() && Orca2Page::find("device") != nullptr; }

bool fetch_sync_machine_info(SyncMachineInfo& out)
{
    Service& service = Service::instance();
    if (service.state() != Service::State::Ready)
        return false;
    const std::string base = service.base_url();
    if (base.empty())
        return false;

    std::string body;
    std::string failure;
    Http::get(base + "/api/v1/devices")
        .header("Authorization", "Bearer " + service.token())
        .header("Accept", "application/json")
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout_max(REQUEST_TIMEOUT)
        .on_complete([&body](std::string response, unsigned) { body = std::move(response); })
        .on_error([&failure](std::string, std::string error, unsigned status) {
            failure = status != 0 ? "HTTP " + std::to_string(status) : error.substr(0, error.find('\n'));
            if (failure.empty())
                failure = "request failed";
        })
        .perform_sync();
    if (!failure.empty()) {
        BOOST_LOG_TRIVIAL(warning) << "orca2: filament sync could not list the helper's printers: " << failure;
        return false;
    }

    const nlohmann::json  devices = nlohmann::json::parse(body, nullptr, false);
    const nlohmann::json* device  = find_sync_device(devices);
    if (device == nullptr) {
        BOOST_LOG_TRIVIAL(info) << "orca2: filament sync found no online Snapmaker U1 on the Device tab";
        return false;
    }
    if (!sync_machine_info(*device, out)) {
        BOOST_LOG_TRIVIAL(warning) << "orca2: filament sync could not read the printer's toolheads";
        return false;
    }
    BOOST_LOG_TRIVIAL(info) << "orca2: filament sync uses " << out.model << " with " << out.slots.size() << " slots from the Device tab";
    return true;
}

void apply_sync_slots(std::vector<ConnectMachineInfo> slots)
{
    PresetBundle* bundle = wxGetApp().preset_bundle;
    if (bundle == nullptr)
        return;
    g_applied       = true;
    g_applied_slots = slots;
    if (Gateway::GatewayDevice::machine_slots_equal(bundle->m_connect_machine_info_list, slots))
        return;
    bundle->m_connect_machine_info_list = std::move(slots);
    refresh_slots_ui();
}

void clear_sync_slots()
{
    PresetBundle* bundle = wxGetApp().preset_bundle;
    if (bundle == nullptr || !g_applied)
        return;
    const bool ours = Gateway::GatewayDevice::machine_slots_equal(bundle->m_connect_machine_info_list, g_applied_slots);
    g_applied       = false;
    g_applied_slots.clear();
    if (!ours || bundle->m_connect_machine_info_list.empty())
        return;
    bundle->m_connect_machine_info_list.clear();
    refresh_slots_ui();
}

}}} // namespace Slic3r::GUI::Orca2
