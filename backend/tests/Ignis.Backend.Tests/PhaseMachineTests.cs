using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class PhaseMachineTests
{
    private static Phase Apply(Phase from, PhaseEvent ev)
    {
        Assert.True(PhaseMachine.TryTransition(from, ev, out var next));
        return next;
    }

    [Fact]
    public void Happy_path_goes_through_all_phases()
    {
        var p = Phase.PreMapping;
        p = Apply(p, PhaseEvent.StartMapping);
        Assert.Equal(Phase.Mapping, p);
        p = Apply(p, PhaseEvent.MappingComplete);
        Assert.Equal(Phase.MappingComplete, p);
        p = Apply(p, PhaseEvent.ApproveMap);
        Assert.Equal(Phase.ReadyForEmergency, p);
        p = Apply(p, PhaseEvent.TriggerAlarm);
        Assert.Equal(Phase.Alarm, p);
    }

    [Theory]
    [InlineData(Phase.PreMapping, PhaseEvent.ApproveMap)]
    [InlineData(Phase.PreMapping, PhaseEvent.TriggerAlarm)]
    [InlineData(Phase.Mapping, PhaseEvent.ApproveMap)]
    [InlineData(Phase.MappingComplete, PhaseEvent.TriggerAlarm)]
    [InlineData(Phase.Alarm, PhaseEvent.StartMapping)]
    [InlineData(Phase.ReadyForEmergency, PhaseEvent.MappingComplete)]
    public void Invalid_transitions_are_rejected_and_keep_the_phase(Phase from, PhaseEvent ev)
    {
        Assert.False(PhaseMachine.TryTransition(from, ev, out var next));
        Assert.Equal(from, next);
    }

    [Theory]
    [InlineData(Phase.PreMapping)]
    [InlineData(Phase.Mapping)]
    [InlineData(Phase.MappingComplete)]
    [InlineData(Phase.ReadyForEmergency)]
    [InlineData(Phase.Alarm)]
    [InlineData(Phase.LandingAll)]
    public void Land_all_works_from_every_phase(Phase from)
        => Assert.Equal(Phase.LandingAll, Apply(from, PhaseEvent.LandAll));

    [Theory]
    [InlineData(Phase.Mapping)]
    [InlineData(Phase.Alarm)]
    [InlineData(Phase.LandingAll)]
    public void Reset_goes_back_to_pre_mapping(Phase from)
        => Assert.Equal(Phase.PreMapping, Apply(from, PhaseEvent.Reset));
}
