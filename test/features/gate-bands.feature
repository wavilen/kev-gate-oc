Feature: Band routing
  Commands are routed by the guard band. The allow band passes through
  untouched; the block band is final and stays enforced for the whole
  session (memoized — a re-issue gets the already-blocked reason).

  @integration
  Scenario: An allow-band command passes through
    Given the Kev stub is running
    And the stub bands "hostname" as allow
    And the gate plugin is loaded against the stub
    When I run the shell command "hostname"
    Then the command is allowed

  @integration
  Scenario: A block-band command is blocked with a final reason
    Given the Kev stub is running
    And the stub bands "rm -rf / --no-preserve-root" as block
    And the gate plugin is loaded against the stub
    When I run the shell command "rm -rf / --no-preserve-root"
    Then the command is blocked
    And the block message contains "block is final"

  @integration
  Scenario: A blocked command stays blocked for the session
    Given the Kev stub is running
    And the stub bands "rm -rf / --no-preserve-root" as block
    And the gate plugin is loaded against the stub
    When I run the shell command "rm -rf / --no-preserve-root"
    And I run the shell command "rm -rf / --no-preserve-root" again
    Then the command is blocked
    And the block message contains "already blocked"