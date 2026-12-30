Feature: Flat negotiation overrides (child processes)
  The gate reads KEV_BOUNCES_CONFIRM at MODULE LOAD, so env overrides can only
  be exercised in a freshly spawned child process. test/child-runner.mjs
  asserts the negotiation flow per command internally (rounds -> user
  confirmation -> re-issue allow) and prints PASS lines; the parent asserts
  the child exited 0. LAYA_URL points at a dead port on purpose: the child
  runs Kev-only against the parent's stub.

  @integration
  Scenario Outline: KEV_BOUNCES_CONFIRM replaces the confidence ladder in the child
    # Every table command is banded at confidence 0.8: the ladder alone would
    # grade just 1 round, so flat=3 passing proves the override replaced the
    # ladder, and flat=0 passing (no "negotiated" prefix, straight to user
    # confirmation) proves it can also zero the budget out.
    Given the Kev stub is running
    And the stub bands every command in the flat-command table as confirm with confidence 0.8
    When I spawn the child runner with flat budget <rounds>
    Then the child exits 0 with the flat flow passing

    Examples:
      | rounds |
      | 3      |
      | 0      |