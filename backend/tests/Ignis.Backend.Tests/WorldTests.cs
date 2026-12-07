using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class WorldTests
{
    // 4x3: wall border, open interior
    //  1 1 1 1
    //  1 0 0 4
    //  1 1 1 1
    private static World NewWorld() => new(new MapDto(4, 3, 0.5,
        new[] { 1, 1, 1, 1, 1, 0, 0, 4, 1, 1, 1, 1 },
        new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));

    [Fact]
    public void Grid_reads_cell_types_and_centers()
    {
        var w = NewWorld();
        Assert.Equal(CellType.Wall, w.CellAt(0, 0));
        Assert.Equal(CellType.Floor, w.CellAt(1, 1));
        Assert.Equal(CellType.Exit, w.CellAt(3, 1));
        Assert.True(w.IsOpen(2, 1));
        Assert.False(w.IsOpen(0, 0));
        Assert.False(w.IsOpen(-1, 1));
        Assert.Equal((0.75, 0.75), w.CellCenter(1, 1));
        Assert.Equal((1, 1), w.CellOf(0.75, 0.75));
    }

    [Fact]
    public void Intensity_is_stored_per_type_and_clamped()
    {
        var w = NewWorld();
        w.SetIntensity(HazardType.Fire, 1, 1, 0.6);
        w.AddIntensity(HazardType.Fire, 1, 1, 0.7);
        w.SetIntensity(HazardType.Smoke, 2, 1, 0.3);

        Assert.Equal(1.0, w.GetIntensity(HazardType.Fire, 1, 1));
        Assert.Equal(0.0, w.GetIntensity(HazardType.Smoke, 1, 1));
        Assert.Equal(0.3, w.GetIntensity(HazardType.Smoke, 2, 1));
        Assert.Single(w.Hazards(HazardType.Fire));
    }

    [Fact]
    public void Hazards_cannot_exist_in_walls_or_outside_the_grid()
    {
        var w = NewWorld();
        w.SetIntensity(HazardType.Gas, 0, 0, 1);
        w.SetIntensity(HazardType.Gas, 9, 9, 1);
        Assert.Empty(w.Hazards(HazardType.Gas));
    }

    [Fact]
    public void Hazard_dtos_follow_the_contract_and_clear_removes_them()
    {
        var w = NewWorld();
        w.SetIntensity(HazardType.Heat, 2, 1, 0.5);
        w.MarkDiscovered(HazardType.Heat, 2, 1);

        var dto = Assert.Single(w.ToHazardDtos());
        Assert.Equal(new[] { 2, 1 }, dto.Cell);
        Assert.Equal(HazardType.Heat, dto.Type);
        Assert.True(dto.Discovered);

        w.ClearHazards();
        Assert.Empty(w.ToHazardDtos());
    }

    [Fact]
    public void Phase_starts_at_pre_mapping()
    {
        Assert.Equal(Phase.PreMapping, NewWorld().Phase);
    }

    [Fact]
    public void Outside_cells_are_solid_and_not_part_of_the_mappable_building()
    {
        // 5 5 5 5 5
        // 5 1 1 1 5
        // 5 1 0 1 5
        // 5 1 1 1 5
        // 5 5 5 5 5   (5 = outside the building)
        var cells = new[]
        {
            5, 5, 5, 5, 5,
            5, 1, 1, 1, 5,
            5, 1, 0, 1, 5,
            5, 1, 1, 1, 5,
            5, 5, 5, 5, 5
        };
        var w = new World(new MapDto(5, 5, 0.5, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));

        Assert.False(w.IsOpen(0, 0));
        Assert.False(w.IsWalkable(0, 0));
        Assert.True(w.IsOpen(2, 2));
        Assert.Equal(5, w.MappableCount); // the floor cell and the 4 walls next to it, none of the outside
    }
}
