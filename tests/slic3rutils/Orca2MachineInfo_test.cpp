#include <catch2/catch_test_macros.hpp>

#include "slic3r/GUI/Orca2/Orca2MachineInfo.hpp"
#include "slic3r/Utils/GatewayDevice.hpp"

#include "libslic3r/PresetBundle.hpp"

#include <nlohmann/json.hpp>

#include <string>
#include <vector>

using namespace Slic3r::GUI::Orca2;

namespace {

nlohmann::json filament(const char* vendor, const char* type, const char* sub_type, const char* color_hex, nlohmann::json color_multi)
{
    return nlohmann::json{{"type", type},          {"sub_type", sub_type}, {"vendor", vendor},
                          {"color_hex", color_hex}, {"color_name", nullptr}, {"detected", true},
                          {"official", true},       {"tag", nullptr},       {"color_multi", std::move(color_multi)}};
}

nlohmann::json toolhead(int index, nlohmann::json nozzle_diameter, nlohmann::json nozzle_volume_type, nlohmann::json filament_json)
{
    return nlohmann::json{{"index", index},
                          {"label", "T" + std::to_string(index + 1)},
                          {"temp", 23.0},
                          {"target", 0.0},
                          {"active", false},
                          {"nozzle_diameter", std::move(nozzle_diameter)},
                          {"nozzle_volume_type", std::move(nozzle_volume_type)},
                          {"filament", std::move(filament_json)}};
}

// The same printer as machine_objects() in GatewayDevice_test.cpp, as the helper's GET /api/v1/devices reports it.
nlohmann::json u1_device()
{
    return nlohmann::json{
        {"id", 1},
        {"name", "Snapmaker U1"},
        {"model", "Snapmaker U1"},
        {"online", true},
        {"state", "idle"},
        {"toolheads",
         nlohmann::json::array(
             {toolhead(0, 0.4, "standard",
                       filament("Snapmaker", "PLA", "Matte", "#2D9E59", {{"mode", 2}, {"colors", nlohmann::json::array({"#2D9E59", "#FFFFFF"})}})),
              toolhead(1, 0.6, "high_flow",
                       filament("Polymaker", "PETG", "NONE", "#FFFFFF", {{"mode", 0}, {"colors", nlohmann::json::array({"#FFFFFF"})}}))})}};
}

// GatewayDevice_test.cpp's machine_objects(), the printer's own print_task_config and extruder objects.
nlohmann::json gateway_objects()
{
    return nlohmann::json{{"extruder", nlohmann::json{{"nozzle_diameter", 0.4}, {"nozzle_volume_type", "standard"}}},
                          {"extruder1", nlohmann::json{{"nozzle_diameter", "0.6"}, {"nozzle_volume_type", "high_flow"}}},
                          {"print_task_config",
                           nlohmann::json{{"filament_vendor", nlohmann::json::array({"Snapmaker", "Polymaker"})},
                                          {"filament_type", nlohmann::json::array({"PLA", "PETG"})},
                                          {"filament_sub_type", nlohmann::json::array({"Matte", "NONE"})},
                                          {"filament_official", nlohmann::json::array({true, false})},
                                          {"filament_exist", nlohmann::json::array({true, true})},
                                          {"filament_color", nlohmann::json::array({4281179737, 4294967295})},
                                          {"filament_color_rgba", nlohmann::json::array({"2D9E59FF", "FFFFFFFF"})},
                                          {"filament_color_multi",
                                           nlohmann::json::array(
                                               {nlohmann::json{{"mode", 2}, {"colors", nlohmann::json::array({"2D9E59", "FFFFFF"})}},
                                                nlohmann::json{{"mode", 0}, {"colors", nlohmann::json::array({"FFFFFF"})}}})}}}};
}

} // namespace

TEST_CASE("Orca2 sync_machine_info matches the gateway's slots for the same printer", "[orca2][machine-slots]")
{
    SyncMachineInfo info;
    REQUIRE(sync_machine_info(u1_device(), info));
    REQUIRE(info.model == "Snapmaker U1");
    REQUIRE(info.name == "Snapmaker U1");
    REQUIRE(info.nozzle_diameters == std::vector<std::string>{"0.4", "0.6"});
    REQUIRE(info.nozzle_volume_types == std::vector<std::string>{"standard", "high_flow"});

    std::vector<ConnectMachineInfo> gateway_slots;
    REQUIRE(Slic3r::Gateway::GatewayDevice::parse_machine_slots(gateway_objects(), gateway_slots));
    REQUIRE(Slic3r::Gateway::GatewayDevice::machine_slots_equal(info.slots, gateway_slots));

    REQUIRE(info.slots.size() == 2);
    REQUIRE(info.slots[0].index == 0);
    REQUIRE(info.slots[0].filament_info == "Snapmaker PLA Matte");
    REQUIRE(info.slots[0].filament_type == "PLA");
    REQUIRE(info.slots[0].nozzle_info == "0.4");
    REQUIRE(info.slots[0].nozzle_volume_type == "standard");
    REQUIRE(info.slots[0].color_info == "#2D9E59");
    REQUIRE(info.slots[0].multiColors == std::vector<std::string>{"#2D9E59", "#FFFFFF"});
    REQUIRE(info.slots[1].filament_info == "Polymaker PETG");
    REQUIRE(info.slots[1].nozzle_info == "0.6");
    REQUIRE(info.slots[1].nozzle_volume_type == "high_flow");
    REQUIRE(info.slots[1].multiColors == std::vector<std::string>{"#FFFFFF"});
    REQUIRE(info.slots[1].colorMode == Slic3r::FilamentColorMode::Segment);
}

TEST_CASE("Orca2 sync_machine_info matches the gateway for empty slots and support sub-types", "[orca2][machine-slots]")
{
    nlohmann::json device                     = u1_device();
    device["toolheads"][0]["filament"]        = nullptr; // filament_exist false: the helper reports no filament
    device["toolheads"][1]["filament"]["sub_type"] = "Support";

    nlohmann::json objects                            = gateway_objects();
    objects["print_task_config"]["filament_exist"]    = nlohmann::json::array({false, true});
    objects["print_task_config"]["filament_sub_type"] = nlohmann::json::array({"Matte", "Support"});

    SyncMachineInfo info;
    REQUIRE(sync_machine_info(device, info));
    std::vector<ConnectMachineInfo> gateway_slots;
    REQUIRE(Slic3r::Gateway::GatewayDevice::parse_machine_slots(objects, gateway_slots));

    REQUIRE(info.slots[0].filament_info == "NONE");
    REQUIRE(info.slots[0].filament_type == "NONE");
    REQUIRE(info.slots[0].filament_info == gateway_slots[0].filament_info);
    REQUIRE(info.slots[0].filament_type == gateway_slots[0].filament_type);
    REQUIRE(info.slots[0].nozzle_info == gateway_slots[0].nozzle_info);
    // Known difference: the gateway keeps an empty slot's leftover colour, the helper reports none (white).
    REQUIRE(info.slots[0].color_info == "#FFFFFF");
    REQUIRE(info.slots[0].multiColors == std::vector<std::string>{"#FFFFFF"});

    REQUIRE(info.slots[1].filament_info == "Polymaker Support For PETG");
    REQUIRE(info.slots[1].filament_info == gateway_slots[1].filament_info);
}

TEST_CASE("Orca2 sync_machine_info treats missing volume types like the gateway", "[orca2][machine-slots]")
{
    nlohmann::json device                            = u1_device();
    device["toolheads"][1]["nozzle_volume_type"]     = nullptr;
    nlohmann::json objects                           = gateway_objects();
    objects["extruder1"].erase("nozzle_volume_type");

    SyncMachineInfo info;
    REQUIRE(sync_machine_info(device, info));
    std::vector<ConnectMachineInfo> gateway_slots;
    REQUIRE(Slic3r::Gateway::GatewayDevice::parse_machine_slots(objects, gateway_slots));
    REQUIRE(Slic3r::Gateway::GatewayDevice::machine_slots_equal(info.slots, gateway_slots));
    REQUIRE(info.slots[0].nozzle_volume_type == "standard");
    REQUIRE(info.slots[1].nozzle_volume_type == "standard");
    REQUIRE(info.nozzle_volume_types.empty());

    device["toolheads"][1]["nozzle_volume_type"] = "tpu_high_flow"; // unknown types read as standard
    REQUIRE(sync_machine_info(device, info));
    REQUIRE(info.nozzle_volume_types == std::vector<std::string>{"standard", "standard"});
}

TEST_CASE("Orca2 sync_machine_info orders slots by toolhead and reads string fields loosely", "[orca2][machine-slots]")
{
    nlohmann::json device = u1_device();
    std::swap(device["toolheads"][0], device["toolheads"][1]);
    device["toolheads"][0]["filament"]["color_multi"] = nullptr; // no multi-colour data: the single colour
    device["toolheads"][1]["nozzle_diameter"]         = "0.4";

    SyncMachineInfo info;
    REQUIRE(sync_machine_info(device, info));
    REQUIRE(info.slots.size() == 2);
    REQUIRE(info.slots[0].index == 0);
    REQUIRE(info.slots[0].nozzle_info == "0.4");
    REQUIRE(info.slots[1].index == 1);
    REQUIRE(info.slots[1].filament_info == "Polymaker PETG");
    REQUIRE(info.slots[1].multiColors == std::vector<std::string>{"#FFFFFF"});
}

TEST_CASE("Orca2 sync_machine_info rejects devices it cannot sync from", "[orca2][machine-slots]")
{
    SyncMachineInfo untouched;
    untouched.model = "unchanged";

    nlohmann::json no_model = u1_device();
    no_model["model"]       = nullptr;
    REQUIRE_FALSE(sync_machine_info(no_model, untouched));

    nlohmann::json no_toolheads  = u1_device();
    no_toolheads["toolheads"]    = nlohmann::json::array();
    REQUIRE_FALSE(sync_machine_info(no_toolheads, untouched));

    // A toolhead without a supported diameter: parse_machine_slots fails the same way (a slot without a nozzle).
    nlohmann::json odd_nozzle                   = u1_device();
    odd_nozzle["toolheads"][1]["nozzle_diameter"] = 0.25;
    REQUIRE_FALSE(sync_machine_info(odd_nozzle, untouched));
    nlohmann::json objects                       = gateway_objects();
    objects["extruder1"]["nozzle_diameter"]      = 0.25;
    std::vector<ConnectMachineInfo> gateway_slots;
    REQUIRE_FALSE(Slic3r::Gateway::GatewayDevice::parse_machine_slots(objects, gateway_slots));

    nlohmann::json no_nozzle                     = u1_device();
    no_nozzle["toolheads"][0]["nozzle_diameter"] = nullptr;
    REQUIRE_FALSE(sync_machine_info(no_nozzle, untouched));

    REQUIRE_FALSE(sync_machine_info(nlohmann::json::array(), untouched));
    REQUIRE(untouched.model == "unchanged");
    REQUIRE(untouched.slots.empty());
}

TEST_CASE("Orca2 find_sync_device picks the first online Snapmaker U1", "[orca2][machine-slots]")
{
    nlohmann::json offline_u1 = u1_device();
    offline_u1["id"]          = 1;
    offline_u1["online"]      = false;
    nlohmann::json voron      = u1_device();
    voron["id"]               = 2;
    voron["model"]            = nullptr;
    nlohmann::json lava       = u1_device(); // a firmware alias of the U1
    lava["id"]                = 3;
    lava["model"]             = "lava";
    nlohmann::json second_u1  = u1_device();
    second_u1["id"]           = 4;

    const nlohmann::json devices{{"items", nlohmann::json::array({offline_u1, voron, lava, second_u1})}};
    const nlohmann::json* picked = find_sync_device(devices);
    REQUIRE(picked != nullptr);
    REQUIRE((*picked)["id"] == 3);

    SyncMachineInfo info;
    REQUIRE(sync_machine_info(*picked, info));
    REQUIRE(info.model == "Snapmaker U1");

    REQUIRE(find_sync_device(nlohmann::json{{"items", nlohmann::json::array({offline_u1, voron})}}) == nullptr);
    REQUIRE(find_sync_device(nlohmann::json{{"items", nlohmann::json::object()}}) == nullptr);
    REQUIRE(find_sync_device(nlohmann::json::object()) == nullptr);
    REQUIRE(find_sync_device(nlohmann::json::array()) == nullptr);
}
