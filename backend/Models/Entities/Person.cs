using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Models.Entities;

public class Person
{
    public string Id { get; set; } = "";
    public double X { get; set; }
    public double Y { get; set; }
    public PersonStatus Status { get; set; } = PersonStatus.Trapped;
    public bool Discovered { get; set; }
    public int Priority { get; set; } = 1;
}
