Feature: Restore-point detection
  repoContext probes a working directory's restore-point state: validated git
  plumbing (not mere .git presence), editor/OS backup artifacts within the
  mtime window, and snapshot directories. Any probe failure fails open — the
  error is recorded and the policy keeps today's conservative confirm.

  @unit
  Scenario: A clean git repo validates as a strong restore point
    Given a clean git repository fixture
    When I probe the restore-point context of the fixture directory
    Then the probe reports no error
    And the context detects git as a validated VCS
    And the working tree is clean
    And nothing is untracked, stashed, or remote
    And the context carries a HEAD short hash and a repo root
    And the restore tier is at least 2

  @unit
  Scenario: An empty directory has no restore points
    Given an empty temporary directory
    When I probe the restore-point context of the fixture directory
    Then the probe reports no error
    And the context detects no VCS and nothing else
    And the restore tier is 0

  @unit
  Scenario: An editor backup artifact is an advisory tier-1 restore point
    Given an empty temporary directory
    And a file "notes.txt.bak" in that directory
    When I probe the restore-point context of the fixture directory
    Then the probe reports no error
    And the context is detected
    And the context detects no VCS
    And the backup artifacts are "*.bak"
    And the restore tier is 1

  @unit
  Scenario: A nonexistent path fails open
    When I probe the restore-point context of a nonexistent path
    Then the probe reports an error
    And the context detects no VCS