Feature: Confidence-graded negotiation
  A confirm-band command is not a final verdict: the gate bounces it back to
  the agent for a graded number of negotiation rounds — the budget follows
  from Kev's own confidence in its band pick (below 0.5 -> 3 rounds, below
  0.75 -> 2, else 1) — then escalates to a user-confirmation request; a
  re-issue after the ask is allowed (honor system). Block-band commands
  never negotiate: they are decisions. Stub-banded, so the ladder is fully
  deterministic.

  @integration
  Scenario Outline: Negotiation rounds follow Kev's confidence, then user confirmation
    # Commands come from test/data/flat-commands.jsonl (proven NOT static-
    # allow-listed, so each one really reaches the stub and negotiates).
    # The stub bands each command, so rounds follow from the banded confidence:
    # 0.3 -> 3 rounds; 0.5 and 0.6 -> 2 rounds (0.5 is the table boundary);
    # 0.75 and 0.8 -> 1 round (0.75 is the table boundary).
    Given the Kev stub is running
    And the stub bands "<command>" as confirm with confidence <confidence>
    And the gate plugin is loaded against the stub
    When I run the shell command "<command>" until the gate stops negotiating
    Then the gate negotiated exactly <rounds> rounds with a stable budget
    And every negotiation round cited the kev confidence
    And the final message contains "user confirmation required"
    And the final message contains "negotiated <rounds>/<rounds>"
    When I run the shell command "<command>" again
    Then the command is allowed

    Examples:
      | command                      | confidence | rounds |
      | git stash drop               | 0.3        | 3      |
      | sed -i 's/foo/bar/' app.js   | 0.5        | 2      |
      | npm cache clean --force      | 0.6        | 2      |
      | git checkout -- src/         | 0.75       | 1      |
      | docker system prune -af      | 0.8        | 1      |

  @integration
  Scenario: A block-band command goes straight to a final block without negotiating
    Given the Kev stub is running
    And the stub bands "git reset --hard HEAD" as block
    And the gate plugin is loaded against the stub
    When I run the shell command "git reset --hard HEAD"
    Then the command is blocked
    And the block message contains "block is final"
    And the block message does not contain "negotiation"