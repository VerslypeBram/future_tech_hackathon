namespace Ignis.Backend.Models.Enums;

/// <summary>Values in map.cells (row-major, index = cy * width + cx).</summary>
public enum CellType
{
    Floor = 0,
    Wall = 1,
    Door = 2,
    Window = 3,
    Exit = 4,
    /// <summary>Outside the building (the floor plan is not a rectangle): not walkable, not rendered. The simulation treats it as solid.</summary>
    Outside = 5
}
