Feature: Plugin registration
  As OpenCode, I load the gate plugin and it registers its tools and hooks
  before any command is judged.

  @unit
  Scenario: The plugin registers the ask_kev tool and all gate hooks
    Given the gate plugin is loaded
    Then the ask_kev tool is registered
    And the execute.before tool hook is registered
    And the execute.after tool hook is registered
    And the session context hook is registered