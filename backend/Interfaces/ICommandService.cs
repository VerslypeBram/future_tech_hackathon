using Ignis.Backend.DTOs;

namespace Ignis.Backend.Interfaces;

public interface ICommandService
{
    /// <summary>Apply a command to the state. Returns false for unknown commands.</summary>
    bool Handle(CommandDto command);
}
