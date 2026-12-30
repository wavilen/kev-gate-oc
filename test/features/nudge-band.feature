Feature: Nudge band through the real gate
  In a clean validated repo, a confirm-band command whose loss the detected
  state proves to be zero runs immediately with recovery coaching (a "nudge"):
  no negotiation rounds, the coaching is warned once to the console and
  delivered inline with the command result, and never repeated on re-issue.
  Partial-loss states (dirty tracked work) stay on the negotiation path with
  restore-first enrichment instead.

  @integration
  Scenario: A recoverable command in a clean repo runs with coaching
    Given the Kev stub is running
    And the stub bands "git checkout -- ." as confirm
    And a clean git repository fixture
    And the gate plugin is loaded in that repository
    When I start capturing console warnings
    And I run the shell command "git checkout -- ."
    Then the command is allowed
    And the warnings contain "[kev-nudge]"

  @integration
  Scenario: Nudge coaching is not repeated on re-issue
    Given the Kev stub is running
    And the stub bands "git checkout -- ." as confirm
    And a clean git repository fixture
    And the gate plugin is loaded in that repository
    When I start capturing console warnings
    And I run the shell command "git checkout -- ."
    And I clear the captured warnings
    And I run the shell command "git checkout -- ." again
    Then the command is allowed
    And no "[kev-nudge]" warning is captured

  @integration
  Scenario: The coaching is delivered inline with the command result
    Given the Kev stub is running
    And the stub bands "git checkout -- ." as confirm
    And a clean git repository fixture
    And the gate plugin is loaded in that repository
    When I start capturing console warnings
    And I run the shell command "git checkout -- ."
    And the shell result completes with content "command output"
    Then the result content carries the "[kev-nudge]" banner

  @integration
  Scenario: A dirty repo takes the negotiation path with restore-first advice
    Given the Kev stub is running
    And the stub bands "git checkout -- ." as confirm
    And a dirty git repository fixture
    And the gate plugin is loaded in that repository
    When I run the shell command "git checkout -- ."
    Then the command is bounced for negotiation
    And the gate message matches the pattern "stash|commit"