// Minimal fake of the Crazyflie firmware headers, only to compile
// src/linkloss_land.c on a PC. Not the real API: see firmware/src/.
#ifndef FAKE_CF_H
#define FAKE_CF_H

#include <stdint.h>
#include <stdbool.h>

// FreeRTOS: 1 tick = 1 ms.
typedef uint32_t TickType_t;
#define M2T(ms) ((TickType_t)(ms))
#define T2M(t) ((uint32_t)(t))
extern TickType_t fake_tick;
static inline TickType_t xTaskGetTickCount(void) { return fake_tick; }
static inline void vTaskDelay(TickType_t t) { (void)t; }

// Param / log: only record the callback so the test can "write" the param.
#define PARAM_GROUP_START(NAME)
#define PARAM_GROUP_STOP(NAME)
#define PARAM_ADD(TYPE, NAME, ADDRESS) \
  static void *const p_##NAME __attribute__((unused)) = (void *)(ADDRESS);
#define PARAM_ADD_WITH_CALLBACK(TYPE, NAME, ADDRESS, CALLBACK)             \
  static void *const p_##NAME __attribute__((unused)) = (void *)(ADDRESS); \
  static void (*const cb_##NAME)(void) __attribute__((unused)) = (CALLBACK);
#define LOG_GROUP_START(NAME)
#define LOG_GROUP_STOP(NAME)
#define LOG_ADD(TYPE, NAME, ADDRESS) \
  static void *const l_##NAME __attribute__((unused)) = (void *)(ADDRESS);

#define DEBUG_PRINT(...) \
  do {                   \
  } while (0)

// Supervisor and high-level commander, controlled by the test.
extern bool fake_flying;
static inline bool supervisorIsFlying(void) { return fake_flying; }

extern int fake_land_calls;
extern float fake_land_height;
extern float fake_land_duration;
static inline int crtpCommanderHighLevelLand(const float h, const float d) {
  fake_land_calls++;
  fake_land_height = h;
  fake_land_duration = d;
  return 0;
}

#endif
