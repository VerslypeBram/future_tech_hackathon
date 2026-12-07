# Out-of-tree Crazyflie app: lands the drone when the link is lost.
# Build with: bash drones/scripts/build_linkloss_app.sh (Linux/WSL2).
# Or by hand from this folder: make cf21bl_defconfig && make
CRAZYFLIE_BASE := $(abspath ../../../firmware)

# Our app-config enables the app layer; the defconfig target loads cf21bl_defconfig first.
OOT_CONFIG := $(CURDIR)/app-config

include $(CRAZYFLIE_BASE)/tools/make/oot.mk
