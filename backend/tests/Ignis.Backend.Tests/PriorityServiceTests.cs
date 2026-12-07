using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class PriorityServiceTests
{
    private static World Hall(int width = 40)
    {
        var cells = new int[width * 3];
        for (var x = 0; x < width; x++) { cells[x] = 1; cells[2 * width + x] = 1; }
        return new World(new MapDto(width, 3, 1.0, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static Person Add(World w, string id, int cx, bool discovered = true, PersonStatus status = PersonStatus.Trapped)
    {
        var (x, y) = w.CellCenter(cx, 1);
        var p = new Person { Id = id, X = x, Y = y, Discovered = discovered, Status = status };
        w.Persons.Add(p);
        return p;
    }

    private static void KnownFire(World w, int cx)
    {
        w.SetIntensity(HazardType.Fire, cx, 1, 1.0);
        w.MarkDiscovered(HazardType.Fire, cx, 1);
    }

    private readonly PriorityService _priority = new();

    [Fact]
    public void Person_closer_to_the_fire_gets_the_higher_priority()
    {
        var w = Hall();
        KnownFire(w, 10);
        var far = Add(w, "p1", 30);
        var near = Add(w, "p2", 12);

        _priority.Update(w, 0);

        Assert.Equal(1, near.Priority);
        Assert.Equal(2, far.Priority);
    }

    [Fact]
    public void Longer_trapped_wins_when_the_distance_is_equal()
    {
        var w = Hall();
        KnownFire(w, 20);
        var a = Add(w, "p1", 15);
        var b = Add(w, "p2", 25);
        a.TrappedSeconds = 10;
        b.TrappedSeconds = 90;

        _priority.Update(w, 0);

        Assert.Equal(1, b.Priority);
        Assert.Equal(2, a.Priority);
    }

    [Fact]
    public void Time_trapped_counts_up_only_while_trapped()
    {
        var w = Hall();
        var trapped = Add(w, "p1", 5);
        var escorted = Add(w, "p2", 8, status: PersonStatus.Escorted);

        _priority.Update(w, 2.5);
        _priority.Update(w, 2.5);

        Assert.Equal(5.0, trapped.TrappedSeconds);
        Assert.Equal(0.0, escorted.TrappedSeconds);
    }

    [Fact]
    public void Only_discovered_trapped_persons_are_ranked()
    {
        var w = Hall();
        KnownFire(w, 10);
        var hidden = Add(w, "p1", 11, discovered: false);
        var safe = Add(w, "p2", 12, status: PersonStatus.Safe);
        var shown = Add(w, "p3", 13);

        _priority.Update(w, 1);

        Assert.Equal(0, hidden.Priority);
        Assert.Equal(0, safe.Priority);
        Assert.Equal(1, shown.Priority);
    }

    [Fact]
    public void Undiscovered_fire_is_not_used_and_ties_are_broken_by_id()
    {
        var w = Hall();
        w.SetIntensity(HazardType.Fire, 10, 1, 1.0); // the firefighters do not know about it yet
        var b = Add(w, "p2", 11);
        var a = Add(w, "p1", 30);

        _priority.Update(w, 0);

        Assert.Equal(1, a.Priority); // equal score 0 -> by id
        Assert.Equal(2, b.Priority);
    }

    [Fact]
    public void Score_grows_with_proximity_and_time_and_stays_in_range()
    {
        var w = Hall();
        KnownFire(w, 10);
        var p = Add(w, "p1", 10);
        var s0 = _priority.Score(w, p);
        p.TrappedSeconds = 1000;
        var s1 = _priority.Score(w, p);

        Assert.True(s1 > s0);
        Assert.InRange(s1, 0, 1.0001);
    }
}
