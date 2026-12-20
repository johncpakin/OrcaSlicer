#include "Orca2MachineInfo.hpp"

#include "libslic3r/FilamentColorLibrary.hpp"
#include "libslic3r/PrintConfig.hpp"
#include "libslic3r/SSWCPProtocol.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <utility>

namespace Slic3r { namespace GUI { namespace Orca2 {

namespace {

constexpr char SYNC_MODEL[] = "Snapmaker U1";

std::string get_string(const nlohmann::json& object, const char* key)
{
    const auto item = object.find(key);
    return item != object.end() && item->is_string() ? item->get<std::string>() : std::string{};
}

// Same mapping as append_nozzle in GatewayDevice.cpp: the "0.2"/"0.4"/"0.6"/"0.8" preset labels, empty for anything
// else.
std::string nozzle_label(const nlohmann::json& value)
{
    double diameter = 0.0;
    if (value.is_number())
        diameter = value.get<double>();
    else if (value.is_string())
        diameter = std::atof(value.get<std::string>().c_str());
    for (const auto& [number, text] : {std::pair<double, const char*>{0.2, "0.2"}, {0.4, "0.4"}, {0.6, "0.6"}, {0.8, "0.8"}})
        if (std::fabs(diameter - number) < 1e-6)
            return text;
    return {};
}

// Same as machine_filament_display_name in GatewayDevice.cpp.
std::string display_name(const std::string& vendor, const std::string& type, const std::string& sub_type)
{
    if (sub_type == "Support")
        return vendor + " Support For " + type;
    return vendor + " " + type + ((sub_type != "NONE" && !sub_type.empty()) ? " " + sub_type : "");
}

// A missing or empty field is "NONE", which is what the gateway path reads for a value that is not a string.
std::string field_or_none(const nlohmann::json& filament, const char* key)
{
    const std::string value = get_string(filament, key);
    return value.empty() ? std::string("NONE") : value;
}

std::string flow_label(const std::string& value) { return value == FLOW_MODE_HIGH_FLOW ? FLOW_MODE_HIGH_FLOW : FLOW_MODE_STANDARD; }

} // namespace

const nlohmann::json* find_sync_device(const nlohmann::json& devices)
{
    if (!devices.is_object())
        return nullptr;
    const auto items = devices.find("items");
    if (items == devices.end() || !items->is_array())
        return nullptr;
    for (const nlohmann::json& item : *items) {
        if (!item.is_object())
            continue;
        const auto online = item.find("online");
        if (online == item.end() || !online->is_boolean() || !online->get<bool>())
            continue;
        if (SSWCPProtocol::normalize_machine_model(get_string(item, "model")) == SYNC_MODEL)
            return &item;
    }
    return nullptr;
}

bool sync_machine_info(const nlohmann::json& device, SyncMachineInfo& out)
{
    if (!device.is_object())
        return false;
    SyncMachineInfo info;
    info.model = SSWCPProtocol::normalize_machine_model(get_string(device, "model"));
    info.name  = get_string(device, "name");
    if (info.model.empty())
        return false;

    const auto toolheads_item = device.find("toolheads");
    if (toolheads_item == device.end() || !toolheads_item->is_array() || toolheads_item->empty())
        return false;
    // In toolhead order, which is the order of print_task_config's per-slot arrays.
    std::vector<std::pair<int, const nlohmann::json*>> toolheads;
    for (const nlohmann::json& toolhead : *toolheads_item) {
        if (!toolhead.is_object())
            return false;
        const auto index = toolhead.find("index");
        if (index == toolhead.end() || !index->is_number_integer() || index->get<std::int64_t>() < 0 ||
            index->get<std::int64_t>() > std::numeric_limits<int>::max())
            return false;
        toolheads.emplace_back(static_cast<int>(index->get<std::int64_t>()), &toolhead);
    }
    std::stable_sort(toolheads.begin(), toolheads.end(), [](const auto& a, const auto& b) { return a.first < b.first; });

    // The gateway takes the volume types from the extruder objects only when every one reports it; otherwise each
    // slot is "standard" and the machine reports none.
    const bool all_flows = std::all_of(toolheads.begin(), toolheads.end(), [](const auto& toolhead) {
        const auto flow = toolhead.second->find("nozzle_volume_type");
        return flow != toolhead.second->end() && flow->is_string();
    });

    for (const auto& [index, toolhead_ptr] : toolheads) {
        const nlohmann::json& toolhead = *toolhead_ptr;
        const auto            nozzle   = toolhead.find("nozzle_diameter");
        const std::string     label    = nozzle == toolhead.end() ? std::string{} : nozzle_label(*nozzle);
        if (label.empty())
            return false;
        const std::string flow = all_flows ? flow_label(toolhead["nozzle_volume_type"].get<std::string>()) : std::string(FLOW_MODE_STANDARD);
        info.nozzle_diameters.push_back(label);
        if (all_flows)
            info.nozzle_volume_types.push_back(flow);

        ConnectMachineInfo slot;
        slot.index              = index;
        slot.nozzle_info        = label;
        slot.nozzle_volume_type = flow;

        const auto filament_item = toolhead.find("filament");
        const bool has_filament  = filament_item != toolhead.end() && filament_item->is_object();
        if (has_filament) {
            const nlohmann::json& filament = *filament_item;
            const std::string     vendor   = field_or_none(filament, "vendor");
            const std::string     type     = field_or_none(filament, "type");
            slot.filament_info             = display_name(vendor, type, field_or_none(filament, "sub_type"));
            slot.filament_type             = type;
            slot.color_info                = NormalizeFilamentHexColor(get_string(filament, "color_hex"), "#FFFFFF");

            const auto multi = filament.find("color_multi");
            if (multi != filament.end() && multi->is_object()) {
                if (const auto colors = multi->find("colors"); colors != multi->end() && colors->is_array())
                    for (const auto& color : *colors)
                        if (color.is_string()) {
                            const std::string normalized = NormalizeFilamentHexColor(color.get<std::string>());
                            if (!normalized.empty())
                                slot.multiColors.emplace_back(normalized);
                        }
                if (const auto mode = multi->find("mode"); mode != multi->end() && mode->is_number_integer() &&
                                                           mode->get<std::int64_t>() >= 0 &&
                                                           mode->get<std::int64_t>() <= std::numeric_limits<int>::max())
                    slot.colorMode = FilamentColorModeFromConfig(static_cast<int>(mode->get<std::int64_t>()));
            }
        } else {
            // An empty slot (print_task_config.filament_exist false). The helper reports no colour for it; the gateway
            // would carry the slot's leftover colour, which nothing shows for a "NONE" slot.
            slot.filament_info = "NONE";
            slot.filament_type = "NONE";
            slot.color_info    = "#FFFFFF";
        }
        if (slot.multiColors.empty() && !slot.color_info.empty())
            slot.multiColors.emplace_back(slot.color_info);
        if (slot.multiColors.size() <= 1)
            slot.colorMode = FilamentColorMode::Segment;
        info.slots.emplace_back(std::move(slot));
    }

    out = std::move(info);
    return true;
}

}}} // namespace Slic3r::GUI::Orca2
