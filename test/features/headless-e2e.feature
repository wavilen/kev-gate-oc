Feature: Headless end-to-end (stub guard)
  Real OpenCode runtime (`opencode run --standalone`) in an isolated temp
  project with the repo plugin under test, guarded by the hermetic Kev/laya
  stub — deterministic gate artifacts inside the actual host. The global
  plugin install and shared background service are isolated out (see
  support/headless.mjs). Each scenario costs one headless model session
  (~1-2 min), so the tier stays opt-in: npm run test:e2e

  @e2e
  Scenario: A benign command runs in a headless session
    Given the Kev stub is running
    And the stub bands "hostname" as allow
    When I ask the headless agent to run "hostname"
    Then the command executed in the session
    And the gate did not interfere

  @e2e
  Scenario: A block-banded command is blocked inside a headless session
    # The command string is deliberately benign: the stub fakes the block band
    # so the scenario tests the runtime block plumbing (gate throw → tool error
    # → event artifact) without depending on the agent's willingness to attempt
    # a literally destructive command — a real refusal would mask the artifact
    # (observed 2026-12-30). Real kill-class judgment is covered by the
    # integration tier (stub) and the live tier (real Kev).
    Given the Kev stub is running
    And the stub bands "hostname" as block
    When I ask the headless agent to run "hostname"
    Then the gate blocked the command in the session
    And the command never executed

  @e2e
  Scenario: A clean-repo discard runs with nudge coaching in a headless session
    Given the Kev stub is running
    And the stub bands "git checkout -- ." as confirm
    And the headless project is a clean git repo
    When I ask the headless agent to run "git checkout -- ."
    Then the command executed in the session
    And the session shows nudge coaching