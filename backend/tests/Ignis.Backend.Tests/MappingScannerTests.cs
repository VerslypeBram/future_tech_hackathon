using Ignis.Backend.DTOs;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class MappingScannerTests
{
    // 20 x 7, 1 m cells: two rooms (x 1..8 and x 11..18) side by side, divider wall at x=9..10 (no door)
    private static World TwoRooms()
    {
        const int w = 20, h = 7;
        var cells = new int[w * h];
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
                cells[y * w + x] = (y == 0 || y == h - 1 || x == 0 || x == w - 1 || x == 9 || x == 10) ? 1 : 0;
        return new World(new MapDto(w, h, 1.0, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static DronePose At(double x, double y, double yaw = 0, bool airborne = true)
        => new("cf1", x, y, 1.0, airborne, yaw);

    private readonly MappingScanner _scanner = new(rangeMeters: 4.0);

    [Fact]
    public void Nothing_is_known_at_the_start()
    {
        var w = TwoRooms();
        Assert.Equal(0, w.Coverage);
        Assert.Empty(w.KnownCells);
        Assert.True(w.MappableCount > 0);
    }

    [Fact]
    public void A_scan_marks_cells_in_range_and_the_walls_it_hits()
    {
        var w = TwoRooms();

        var added = _scanner.Scan(w, new[] { At(4.5, 3.5) });

        Assert.True(added > 0);
        Assert.True(w.IsKnown(4, 3));          // own cell
        Assert.True(w.IsKnown(6, 3));          // in front
        Assert.True(w.IsKnown(4, 0));          // wall above, hit by the left/right cone (3.5 m away)
        Assert.False(w.IsKnown(1, 5));         // diagonal, outside the four cones
        Assert.InRange(w.Coverage, 0.01, 0.99);
    }

    [Fact]
    public void Range_is_limited()
    {
        var w = TwoRooms();
        _scanner.Scan(w, new[] { At(1.5, 3.5) });

        Assert.True(w.IsKnown(4, 3));
        Assert.False(w.IsKnown(8, 3)); // 7 m away
    }

    [Fact]
    public void Walls_block_the_rays_so_the_other_room_stays_unknown()
    {
        var w = TwoRooms();
        _scanner.Scan(w, new[] { At(8.5, 3.5) }); // right next to the divider

        Assert.True(w.IsKnown(9, 3));   // the wall itself is seen
        Assert.False(w.IsKnown(10, 3)); // the second wall cell behind it is not
        Assert.False(w.IsKnown(11, 3)); // nor the room behind
    }

    [Fact]
    public void Grounded_drones_do_not_map()
    {
        var w = TwoRooms();
        Assert.Equal(0, _scanner.Scan(w, new[] { At(4.5, 3.5, airborne: false) }));
        Assert.Equal(0, w.Coverage);
    }

    [Fact]
    public void Coverage_grows_with_more_scans_and_known_cells_are_not_counted_twice()
    {
        var w = TwoRooms();
        _scanner.Scan(w, new[] { At(2.5, 2.5) });
        var c1 = w.Coverage;
        Assert.Equal(0, _scanner.Scan(w, new[] { At(2.5, 2.5) })); // same pose, nothing new

        foreach (var (x, y) in new[] { (2.5, 4.5), (5.5, 2.5), (5.5, 4.5), (7.5, 3.5) })
            _scanner.Scan(w, new[] { At(x, y), At(x, y, yaw: 45) });

        Assert.True(w.Coverage > c1);
        Assert.True(w.Coverage <= 1.0);
        Assert.True(w.KnownCells.SequenceEqual(w.KnownCells.OrderBy(i => i))); // ascending, for state.knownCells
    }

    [Fact]
    public void Both_rooms_can_be_mapped_to_full_coverage_and_clear_resets()
    {
        var w = TwoRooms();
        // fly a grid pattern through the left room (x 1..8) and the right room (x 11..18)
        for (var rx = 0; rx <= 10; rx += 10)
            for (var x = 1.5; x <= 8.5; x += 1)
                for (var y = 1.5; y <= 5.5; y += 1)
                    foreach (var yaw in new[] { 0.0, 45.0 })
                        _scanner.Scan(w, new[] { At(rx + x, y, yaw) });

        Assert.True(w.Coverage > 0.95, $"coverage {w.Coverage}");

        w.ClearKnown();
        Assert.Equal(0, w.Coverage);
        Assert.Empty(w.KnownCells);
    }
}
