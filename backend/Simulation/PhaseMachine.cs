using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

public enum PhaseEvent
{
    StartMapping,
    MappingComplete,   // coverage reached; raised by the mapping logic, not by a user command
    ApproveMap,
    TriggerAlarm,
    LandAll,
    Reset
}

/// <summary>
/// Scenario phase machine (pure logic):
/// PRE_MAPPING -> MAPPING -> MAPPING_COMPLETE -(approve_map)-> READY_FOR_EMERGENCY -(trigger_alarm)-> ALARM
/// land_all works from every phase -> LANDING_ALL (safety). reset -> PRE_MAPPING from every phase.
/// </summary>
public static class PhaseMachine
{
    public static bool TryTransition(Phase current, PhaseEvent ev, out Phase next)
    {
        next = current;
        switch (ev)
        {
            case PhaseEvent.Reset:
                next = Phase.PreMapping;
                return true;

            case PhaseEvent.LandAll:
                next = Phase.LandingAll; // idempotent
                return true;

            case PhaseEvent.StartMapping when current == Phase.PreMapping:
                next = Phase.Mapping;
                return true;

            case PhaseEvent.MappingComplete when current == Phase.Mapping:
                next = Phase.MappingComplete;
                return true;

            case PhaseEvent.ApproveMap when current == Phase.MappingComplete:
                next = Phase.ReadyForEmergency;
                return true;

            case PhaseEvent.TriggerAlarm when current == Phase.ReadyForEmergency:
                next = Phase.Alarm;
                return true;

            default:
                return false;
        }
    }
}
