#pragma once

// Prepare's filament sync without Snapmaker's connection service: the machine information the sync needs, built from
// one printer of the helper service's device list (GET /api/v1/devices, see orca2/orca2d/orca2d/device.py) instead of
// the gateway's device snapshot. Pure functions of the JSON with no GUI or network, so they are unit tested on their
// own (tests/slic3rutils/Orca2MachineInfo_test.cpp). The result has the formats Gateway::GatewayDevice produces for the
// same printer (query_machine_info and parse_machine_slots), which the rest of the application consumes.

#include "libslic3r/PresetBundle.hpp"

#include <nlohmann/json.hpp>

#include <string>
#include <vector>

namespace Slic3r { namespace GUI { namespace Orca2 {

struct SyncMachineInfo
{
    std::string model; // normalised (SSWCPProtocol::normalize_machine_model): "Snapmaker U1"
    std::string name;
    // Per toolhead, "0.2"/"0.4"/"0.6"/"0.8"; other diameters are dropped, as by the gateway path.
    std::vector<std::string> nozzle_diameters;
    // Per toolhead, "standard"/"high_flow"; empty unless every toolhead reports a volume type.
    std::vector<std::string> nozzle_volume_types;
    // One per toolhead, in toolhead order, as parse_machine_slots builds them from print_task_config.
    std::vector<ConnectMachineInfo> slots;
};

// The device the sync uses from a GET /api/v1/devices answer: the first item that is online and whose model normalises
// to "Snapmaker U1". nullptr when there is none.
const nlohmann::json* find_sync_device(const nlohmann::json& devices);

// Converts one device of that list. Returns false, leaving out untouched, when the device has no model or no
// toolheads, or a toolhead has no supported nozzle diameter (parse_machine_slots fails the same way for a slot
// without a nozzle).
bool sync_machine_info(const nlohmann::json& device, SyncMachineInfo& out);

}}} // namespace Slic3r::GUI::Orca2
