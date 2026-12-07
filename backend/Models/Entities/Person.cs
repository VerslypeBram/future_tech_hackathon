using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Models.Entities;

public class Person
{
    public string Id { get; set; } = "";
    public double X { get; set; }
    public double Y { get; set; }
    public PersonStatus Status { get; set; } = PersonStatus.Trapped;
    public bool Discovered { get; set; }
    /// <summary>1 = most urgent among the discovered, trapped persons; 0 = not ranked (not discovered or not trapped).</summary>
    public int Priority { get; set; } = 1;

    /// <summary>Seconds this person has been trapped (counted by PriorityService.Update).</summary>
    public double TrappedSeconds { get; set; }
}
