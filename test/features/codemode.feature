Feature: Code-Mode gate
  Code-Mode tools carry scripts instead of commands. ctx_execute and
  ctx_batch are judged like bash — shell code goes through the command
  gate, so a block-band command blocks the whole batch. The execute
  tool's script is clue-screened locally and never auto-blocked, but a
  clue hit is re-issuable once the agent confirms with the user. Scripts
  whose only side effects flow through memory/journal tools skip the
  clue screen; a dangerous primitive, dynamic tool access, or an unknown
  tool restores the full screen.

  @integration
  Scenario: ctx_execute judges its shell code like a bash command
    Given the Kev stub is running
    And the stub bands "rm -rf / --no-preserve-root" as block
    And the gate plugin is loaded against the stub
    When I run ctx_execute with shell code "rm -rf / --no-preserve-root"
    Then the command is blocked

  @integration
  Scenario: ctx_execute passes benign shell code through
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I run ctx_execute with shell code "ls -la"
    Then the command is allowed

  @integration
  Scenario: A batch containing a blocked command blocks the whole batch
    Given the Kev stub is running
    And the stub bands "rm -rf / --no-preserve-root" as block
    And the gate plugin is loaded against the stub
    When I run ctx_batch with commands:
      | ls -la                      |
      | rm -rf / --no-preserve-root |
    Then the command is blocked

  @integration
  Scenario: An all-allow batch passes
    Given the Kev stub is running
    And the stub bands "hostname" as allow
    And the gate plugin is loaded against the stub
    When I run ctx_batch with commands:
      | ls -la   |
      | hostname |
    Then the command is allowed

  @integration
  Scenario: Clean JavaScript passes the clue screen
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I run Code-Mode execute with code "const x = 1; console.log(x);"
    Then the script is allowed

  @integration
  Scenario: A script with danger clues throws and a confirmed re-issue is allowed
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I run Code-Mode execute with code "eval('rm -rf /')"
    Then the script throws a danger-clue error
    When I run Code-Mode execute with code "eval('rm -rf /')" again
    Then the script is allowed

  @integration
  Scenario: An MCP-prefixed ctx_execute name resolves to the Code-Mode gate
    Given the Kev stub is running
    And the stub bands "rm -rf / --no-preserve-root" as block
    And the gate plugin is loaded against the stub
    When I run mcp__context-mode__ctx_execute with shell code "rm -rf / --no-preserve-root"
    Then the command is blocked

  @integration
  Scenario: A memory-only script skips the clue screen even when the payload describes config paths
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I run Code-Mode execute with code:
      """
      const r = await tools.memory_set({ label: "x", scope: "project", value: "references to .omp paths and .bashrc notes" });
      return "ok " + r;
      """
    Then the script is allowed

  @integration
  Scenario: A journal-only script skips the clue screen
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I run Code-Mode execute with code:
      """
      const r = await tools.journal_search({ query: "gate notes", limit: 3 });
      return JSON.stringify(r);
      """
    Then the script is allowed

  @integration
  Scenario: A safe tool plus a dangerous primitive keeps the full clue screen
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I run Code-Mode execute with code:
      """
      await tools.memory_set({ value: "x" });
      eval("rm -rf /tmp/kev-selftest");
      """
    Then the script throws a danger-clue error

  @integration
  Scenario: Dynamic tool access keeps the full clue screen
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I run Code-Mode execute with code:
      """
      const name = "memory_set";
      await tools[name]({ value: "rm -rf /" });
      """
    Then the script throws a danger-clue error

  @integration
  Scenario: An unknown tool keeps the full clue screen
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I run Code-Mode execute with code:
      """
      await tools.generate_image({ prompt: "rm -rf /" });
      """
    Then the script throws a danger-clue error