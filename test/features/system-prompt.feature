Feature: System prompt nudge
  The session context hook appends an ask_kev nudge to the system prompt
  so the agent knows the cheap local decision model exists. A prompt
  that already mentions ask_kev is left untouched — no double nudging.

  @integration
  Scenario: The nudge is appended to a plain system prompt
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I fire the session context hook with system text "You are an agent."
    Then the system text gains the ask_kev nudge

  @integration
  Scenario: A prompt that already mentions ask_kev is left unchanged
    Given the Kev stub is running
    And the gate plugin is loaded against the stub
    When I fire the session context hook with system text "base ask_kev here"
    Then the system text is left unchanged