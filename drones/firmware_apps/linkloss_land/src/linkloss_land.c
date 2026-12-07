/**
 * linkloss_land: on-board failsafe for the Crazyflie 2.1 Brushless.
 *
 * The backend sends a heartbeat by writing the parameter `linkloss.hb`
 * (any write counts, at least 2 Hz). When no heartbeat arrives for
 * LINKLOSS_TIMEOUT_MS, the drone lands itself with the high-level commander.
 * This is the same rule as the simulated drones (drones/bridge.py,
 * HEARTBEAT_TIMEOUT_S = 2.0), but running as real firmware.
 *
 * Behaviour:
 *  - Disarmed until the first heartbeat, so a drone on the bench never
 *    lands by itself before the backend has connected.
 *  - Only acts while flying. On the ground there is nothing to land.
 *  - Lands once per link loss. A new heartbeat re-arms the failsafe.
 *  - `linkloss.enable` = 0 switches the failsafe off (bench tests only).
 *
 * Log group `linkloss`: state (0 waiting, 1 armed, 2 landing), age_ms.
 */

#include <stdint.h>
#include <stdbool.h>

#include "app.h"
#include "FreeRTOS.h"
#include "task.h"

#include "param.h"
#include "log.h"
#include "supervisor.h"
#include "crtp_commander_high_level.h"

#define DEBUG_MODULE "LINKLOSS"
#include "debug.h"

#define LINKLOSS_TIMEOUT_MS 2000
#define LINKLOSS_CHECK_MS 100
#define LINKLOSS_LAND_HEIGHT_M 0.0f
#define LINKLOSS_LAND_DURATION_S 2.0f

typedef enum {
  STATE_WAITING = 0,  // no heartbeat seen yet
  STATE_ARMED = 1,    // heartbeats arriving
  STATE_LANDING = 2,  // link lost, land command sent
} LinkLossState;

static uint8_t hb = 0;
static uint8_t enabled = 1;
static volatile TickType_t lastHeartbeatTick = 0;
static volatile bool heartbeatSeen = false;
static LinkLossState state = STATE_WAITING;
static uint32_t ageMs = 0;

// Called by the param subsystem on every write to linkloss.hb.
static void heartbeatCallback(void) {
  lastHeartbeatTick = xTaskGetTickCount();
  heartbeatSeen = true;
}

// One check of the failsafe. Called every LINKLOSS_CHECK_MS by appMain, and
// directly by the host-side test (test/test_linkloss_land.c).
static void linkLossStep(void) {
  if (!heartbeatSeen) {
    state = STATE_WAITING;
    ageMs = 0;
    return;
  }

  ageMs = T2M(xTaskGetTickCount() - lastHeartbeatTick);
  const bool linkLost = ageMs > LINKLOSS_TIMEOUT_MS;

  if (!linkLost) {
    state = STATE_ARMED;  // a fresh heartbeat re-arms after a landing
    return;
  }

  if (state == STATE_LANDING || !enabled || !supervisorIsFlying()) {
    return;
  }

  DEBUG_PRINT("No heartbeat for %lu ms, landing\n", (unsigned long)ageMs);
  crtpCommanderHighLevelLand(LINKLOSS_LAND_HEIGHT_M, LINKLOSS_LAND_DURATION_S);
  state = STATE_LANDING;
}

void appMain() {
  DEBUG_PRINT("Link-loss failsafe ready (%d ms)\n", LINKLOSS_TIMEOUT_MS);

  while (1) {
    vTaskDelay(M2T(LINKLOSS_CHECK_MS));
    linkLossStep();
  }
}

PARAM_GROUP_START(linkloss)
PARAM_ADD_WITH_CALLBACK(PARAM_UINT8, hb, &hb, &heartbeatCallback)
PARAM_ADD(PARAM_UINT8, enable, &enabled)
PARAM_GROUP_STOP(linkloss)

LOG_GROUP_START(linkloss)
LOG_ADD(LOG_UINT8, state, &state)
LOG_ADD(LOG_UINT32, age_ms, &ageMs)
LOG_GROUP_STOP(linkloss)
