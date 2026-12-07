// Host-side test of the linkloss_land logic. Compiles the real app source with
// fake firmware headers (test/stubs) and drives linkLossStep() with a fake clock.
// Run: bash drones/scripts/test_linkloss_app.sh
#include <stdio.h>

#include "../src/linkloss_land.c"

TickType_t fake_tick = 0;
bool fake_flying = false;
int fake_land_calls = 0;
float fake_land_height = -1.0f;
float fake_land_duration = -1.0f;

static int failures = 0;
static int checks = 0;
#define CHECK(cond, msg)                                       \
  do {                                                         \
    checks++;                                                  \
    if (!(cond)) {                                             \
      failures++;                                              \
      printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, (msg)); \
    }                                                          \
  } while (0)

// Reset the app and the fakes to power-on state.
static void reset(void) {
  fake_tick = 100000;
  fake_flying = false;
  fake_land_calls = 0;
  fake_land_height = fake_land_duration = -1.0f;
  hb = 0;
  enabled = 1;
  lastHeartbeatTick = 0;
  heartbeatSeen = false;
  state = STATE_WAITING;
  ageMs = 0;
}

// Write the linkloss.hb param like the backend does (the firmware calls the callback).
static void write_heartbeat(void) {
  hb++;
  cb_hb();
}

// Advance the fake clock in 100 ms steps (the real check period), running the check each step.
static void run_ms(uint32_t ms) {
  for (uint32_t t = 0; t < ms; t += LINKLOSS_CHECK_MS) {
    fake_tick += LINKLOSS_CHECK_MS;
    linkLossStep();
  }
}

static void test_param_registered(void) {
  printf("test_param_registered\n");
  CHECK(cb_hb == heartbeatCallback, "linkloss.hb must call heartbeatCallback on write");
}

static void test_waiting_until_first_heartbeat(void) {
  printf("test_waiting_until_first_heartbeat\n");
  reset();
  fake_flying = true;
  run_ms(10000);
  CHECK(fake_land_calls == 0, "must not land before the first heartbeat");
  CHECK(state == STATE_WAITING, "state stays waiting");
}

static void test_no_land_within_timeout(void) {
  printf("test_no_land_within_timeout\n");
  reset();
  fake_flying = true;
  write_heartbeat();
  run_ms(2000);  // age == 2000 ms is not yet "more than 2 s"
  CHECK(fake_land_calls == 0, "no land at exactly 2000 ms");
  CHECK(state == STATE_ARMED, "armed while link is fine");
}

static void test_lands_after_timeout(void) {
  printf("test_lands_after_timeout\n");
  reset();
  fake_flying = true;
  write_heartbeat();
  run_ms(2100);
  CHECK(fake_land_calls == 1, "lands once after 2 s without heartbeat");
  CHECK(state == STATE_LANDING, "state is landing");
  CHECK(fake_land_height == 0.0f, "lands to the floor");
  CHECK(fake_land_duration == 2.0f, "land takes 2 s");
}

static void test_lands_only_once(void) {
  printf("test_lands_only_once\n");
  reset();
  fake_flying = true;
  write_heartbeat();
  run_ms(10000);
  CHECK(fake_land_calls == 1, "one land command per link loss, not one per check");
}

static void test_steady_heartbeat_never_lands(void) {
  printf("test_steady_heartbeat_never_lands\n");
  reset();
  fake_flying = true;
  for (int i = 0; i < 100; i++) {  // 5 Hz for 20 s
    write_heartbeat();
    run_ms(200);
  }
  CHECK(fake_land_calls == 0, "never lands while heartbeats arrive");
  CHECK(state == STATE_ARMED, "stays armed");
}

static void test_not_flying_does_not_land(void) {
  printf("test_not_flying_does_not_land\n");
  reset();
  fake_flying = false;
  write_heartbeat();
  run_ms(5000);
  CHECK(fake_land_calls == 0, "on the ground there is nothing to land");
}

static void test_rearms_after_landing(void) {
  printf("test_rearms_after_landing\n");
  reset();
  fake_flying = true;
  write_heartbeat();
  run_ms(3000);
  CHECK(fake_land_calls == 1, "first loss lands");
  write_heartbeat();
  run_ms(100);
  CHECK(state == STATE_ARMED, "a new heartbeat re-arms");
  run_ms(3000);
  CHECK(fake_land_calls == 2, "second loss lands again");
}

static void test_disabled(void) {
  printf("test_disabled\n");
  reset();
  fake_flying = true;
  enabled = 0;
  write_heartbeat();
  run_ms(10000);
  CHECK(fake_land_calls == 0, "linkloss.enable = 0 switches the failsafe off");
}

static void test_tick_wraparound(void) {
  printf("test_tick_wraparound\n");
  reset();
  fake_flying = true;
  fake_tick = 0xFFFFFF00u;  // 256 ms before the 32-bit tick counter wraps
  write_heartbeat();
  run_ms(1500);  // crosses the wrap
  CHECK(fake_land_calls == 0, "no false land when the tick counter wraps");
  run_ms(1000);
  CHECK(fake_land_calls == 1, "still lands on time after the wrap");
}

static void test_takeoff_after_link_lost(void) {
  printf("test_takeoff_after_link_lost (documents current behaviour)\n");
  reset();
  fake_flying = false;
  write_heartbeat();
  run_ms(5000);  // link lost while on the ground
  fake_flying = true;  // someone else (e.g. cfclient) takes off
  run_ms(100);
  CHECK(fake_land_calls == 1, "flying with a lost link lands immediately");
}

int main(void) {
  test_param_registered();
  test_waiting_until_first_heartbeat();
  test_no_land_within_timeout();
  test_lands_after_timeout();
  test_lands_only_once();
  test_steady_heartbeat_never_lands();
  test_not_flying_does_not_land();
  test_rearms_after_landing();
  test_disabled();
  test_tick_wraparound();
  test_takeoff_after_link_lost();
  printf("\n%d checks, %d failed\n", checks, failures);
  return failures ? 1 : 0;
}
