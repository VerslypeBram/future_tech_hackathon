using System.Text.Json.Serialization;

namespace Ignis.Backend.Models.Enums;

// All enums serialize as the exact strings from the shared contract.

[JsonConverter(typeof(JsonStringEnumConverter<Phase>))]
public enum Phase
{
    [JsonStringEnumMemberName("PRE_MAPPING")] PreMapping,
    [JsonStringEnumMemberName("MAPPING")] Mapping,
    [JsonStringEnumMemberName("MAPPING_COMPLETE")] MappingComplete,
    [JsonStringEnumMemberName("READY_FOR_EMERGENCY")] ReadyForEmergency,
    [JsonStringEnumMemberName("ALARM")] Alarm,
    [JsonStringEnumMemberName("LANDING_ALL")] LandingAll
}

[JsonConverter(typeof(JsonStringEnumConverter<DroneMode>))]
public enum DroneMode
{
    [JsonStringEnumMemberName("DOCKED")] Docked,
    [JsonStringEnumMemberName("LAUNCHING")] Launching,
    [JsonStringEnumMemberName("MAPPING")] Mapping,
    [JsonStringEnumMemberName("SCANNING")] Scanning,
    [JsonStringEnumMemberName("ESCORTING_PERSON")] EscortingPerson,
    [JsonStringEnumMemberName("GUIDING_FIREFIGHTERS")] GuidingFirefighters,
    [JsonStringEnumMemberName("WINDOW_INSPECTION")] WindowInspection,
    [JsonStringEnumMemberName("RETURNING")] Returning,
    [JsonStringEnumMemberName("LANDING")] Landing,
    [JsonStringEnumMemberName("LANDED")] Landed,
    [JsonStringEnumMemberName("LOST")] Lost
}

[JsonConverter(typeof(JsonStringEnumConverter<HazardType>))]
public enum HazardType
{
    [JsonStringEnumMemberName("fire")] Fire,
    [JsonStringEnumMemberName("smoke")] Smoke,
    [JsonStringEnumMemberName("heat")] Heat,
    [JsonStringEnumMemberName("gas")] Gas
}

[JsonConverter(typeof(JsonStringEnumConverter<PersonStatus>))]
public enum PersonStatus
{
    [JsonStringEnumMemberName("TRAPPED")] Trapped,
    [JsonStringEnumMemberName("ESCORTED")] Escorted,
    [JsonStringEnumMemberName("SAFE")] Safe
}

[JsonConverter(typeof(JsonStringEnumConverter<RouteKind>))]
public enum RouteKind
{
    [JsonStringEnumMemberName("escort")] Escort,
    [JsonStringEnumMemberName("firefighter")] Firefighter
}

[JsonConverter(typeof(JsonStringEnumConverter<AlertLevel>))]
public enum AlertLevel
{
    [JsonStringEnumMemberName("info")] Info,
    [JsonStringEnumMemberName("warning")] Warning,
    [JsonStringEnumMemberName("critical")] Critical
}

[JsonConverter(typeof(JsonStringEnumConverter<CommandType>))]
public enum CommandType
{
    [JsonStringEnumMemberName("start_mapping")] StartMapping,
    [JsonStringEnumMemberName("approve_map")] ApproveMap,
    [JsonStringEnumMemberName("trigger_alarm")] TriggerAlarm,
    [JsonStringEnumMemberName("ignite")] Ignite,
    [JsonStringEnumMemberName("extinguish")] Extinguish,
    [JsonStringEnumMemberName("land_all")] LandAll,
    [JsonStringEnumMemberName("return_home")] ReturnHome,
    [JsonStringEnumMemberName("resume")] Resume,
    [JsonStringEnumMemberName("clear_map")] ClearMap,
    [JsonStringEnumMemberName("cut_link")] CutLink,
    [JsonStringEnumMemberName("reset")] Reset
}

[JsonConverter(typeof(JsonStringEnumConverter<DroneCmdType>))]
public enum DroneCmdType
{
    [JsonStringEnumMemberName("takeoff")] Takeoff,
    [JsonStringEnumMemberName("go_to")] GoTo,
    [JsonStringEnumMemberName("land")] Land,
    [JsonStringEnumMemberName("stop")] Stop,
    [JsonStringEnumMemberName("set_led")] SetLed
}

[JsonConverter(typeof(JsonStringEnumConverter<HlState>))]
public enum HlState
{
    [JsonStringEnumMemberName("IDLE")] Idle,
    [JsonStringEnumMemberName("TAKING_OFF")] TakingOff,
    [JsonStringEnumMemberName("FLYING")] Flying,
    [JsonStringEnumMemberName("LANDING")] Landing,
    [JsonStringEnumMemberName("LANDED")] Landed
}
