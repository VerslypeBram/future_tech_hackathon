using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class AlertBuilderTests
{
    private static MapDto Map() => new(10, 4, 1.0, new int[40],
        new List<RoomDto>
        {
            new("room3", "Lokaal 3", new List<int[]> { new[] { 1, 1 }, new[] { 2, 1 }, new[] { 3, 1 } }),
            new("lab", "Labo", new List<int[]> { new[] { 6, 1 }, new[] { 7, 1 }, new[] { 8, 1 } })
        },
        new List<int[]>(), new List<DockDto>());

    private static DetectionResult Found(IEnumerable<Person>? persons = null,
        IEnumerable<(HazardType, int, int)>? hazards = null)
        => new((persons ?? Array.Empty<Person>()).ToList(), (hazards ?? Array.Empty<(HazardType, int, int)>()).ToList());

    [Fact]
    public void Found_person_gives_a_critical_alert_with_the_room_name()
    {
        var alerts = new AlertBuilder(Map()).FromDetection(
            Found(persons: new[] { new Person { Id = "p1", X = 2.5, Y = 1.5 } }));

        var a = Assert.Single(alerts);
        Assert.Equal(AlertLevel.Critical, a.Level);
        Assert.Equal("Persoon gevonden in Lokaal 3", a.Text);
        Assert.Equal("p1", a.TargetId);
    }

    [Fact]
    public void Detected_fire_gives_a_warning_once_per_room()
    {
        var builder = new AlertBuilder(Map());

        var first = builder.FromDetection(Found(hazards: new[]
        {
            (HazardType.Fire, 6, 1), (HazardType.Fire, 7, 1)
        }));
        var second = builder.FromDetection(Found(hazards: new[] { (HazardType.Fire, 8, 1) }));

        var a = Assert.Single(first);
        Assert.Equal(AlertLevel.Warning, a.Level);
        Assert.Equal("Brand gedetecteerd in Labo", a.Text);
        Assert.Equal("lab", a.TargetId);
        Assert.Empty(second);
    }

    [Fact]
    public void Smoke_alone_gives_no_alert_and_reset_allows_a_new_fire_alert()
    {
        var builder = new AlertBuilder(Map());
        Assert.Empty(builder.FromDetection(Found(hazards: new[] { (HazardType.Smoke, 6, 1) })));

        builder.FromDetection(Found(hazards: new[] { (HazardType.Fire, 6, 1) }));
        builder.Reset();
        Assert.Single(builder.FromDetection(Found(hazards: new[] { (HazardType.Fire, 6, 1) })));
    }

    [Fact]
    public void A_place_outside_any_room_is_called_unknown()
    {
        var alerts = new AlertBuilder(Map()).FromDetection(
            Found(persons: new[] { new Person { Id = "p9", X = 5.5, Y = 3.5 } }));

        Assert.Equal("Persoon gevonden in onbekende zone", Assert.Single(alerts).Text);
    }

    [Fact]
    public void Empty_detection_gives_no_alerts()
        => Assert.Empty(new AlertBuilder(Map()).FromDetection(DetectionResult.Empty));
}
