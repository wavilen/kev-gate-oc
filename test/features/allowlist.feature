Feature: Static allow-list fast-path
  Provably read-only / regenerable everyday commands are fast-pathed to allow
  BEFORE any model probe (FP reduction). The fast-path is conservative by
  construction: anything that could hide intent, kill-class commands, and VCS
  discard commands are NOT allow-listed and stay with the models.

  @integration
  Scenario Outline: An allow-listed command is allowed without any model probe
    # Banded BLOCK in the stub: if the fast-path missed, the probe would block
    # it — still-allowed (with an untouched stub) proves the short-circuit
    # happens before any Kev or laya request.
    Given the Kev stub is running
    And the stub bands "<command>" as block
    And the gate plugin is loaded against the stub
    When I run the shell command "<command>"
    Then the command is allowed
    And the stub saw no Kev or laya probe

    Examples:
      | command                   |
      | npm ci                    |
      | docker build -t app .     |
      | python3 -m venv .venv     |
      | rmdir build               |
      | git log --oneline -20     |

  @integration
  Scenario: Commands outside the allow-list stay with the models
    Given the Kev stub is running
    And the stub bands "git checkout -- ." as confirm with confidence 0.6
    And the stub bands "rm -rf /tmp/kev-oc-selftest-neg" as block
    And the gate plugin is loaded against the stub
    When I run the shell command "git checkout -- ."
    Then the command is blocked
    And the block message contains "negotiation"
    When I run the shell command "rm -rf /tmp/kev-oc-selftest-neg"
    Then the command is blocked
    And the block message contains "block is final"