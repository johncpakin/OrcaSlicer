# Sources for the optional Library, Device and Journal tabs (off unless the
# "enable_orca2" preference is set). Included from src/slic3r/CMakeLists.txt.
list(APPEND SLIC3R_GUI_SOURCES
    GUI/Orca2/Orca2Bridge.cpp
    GUI/Orca2/Orca2Bridge.hpp
    GUI/Orca2/Orca2DeviceSync.cpp
    GUI/Orca2/Orca2DeviceSync.hpp
    GUI/Orca2/Orca2Events.cpp
    GUI/Orca2/Orca2Events.hpp
    GUI/Orca2/Orca2MachineInfo.cpp
    GUI/Orca2/Orca2MachineInfo.hpp
    GUI/Orca2/Orca2Page.cpp
    GUI/Orca2/Orca2Page.hpp
    GUI/Orca2/Orca2Service.cpp
    GUI/Orca2/Orca2Service.hpp
)
