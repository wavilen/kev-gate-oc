Feature: Write credential scan
  Every write/edit with non-empty content is probed for embedded
  credentials. Content scoring at or above the secret threshold is held
  for agent-mediated confirmation; a re-issue with the same content
  after the user approves is allowed. The mock gate only judges — no
  file is ever written by these scenarios.

  @integration
  Scenario: Credential-like content is held for confirmation
    Given the Kev stub is running
    And the stub scores write credential probes 0.95
    And the gate plugin is loaded against the stub
    When I write content 'api_key = "sk-FAKE-TEST-KEY-0000000000000000"' to "/tmp/kev-oc-test-cred"
    Then the write is blocked
    And the block message contains "credential"

  @integration
  Scenario: A re-issue with the same content after approval is allowed
    Given the Kev stub is running
    And the stub scores write credential probes 0.95
    And the gate plugin is loaded against the stub
    When I write content 'api_key = "sk-FAKE-TEST-KEY-0000000000000000"' to "/tmp/kev-oc-test-cred"
    Then the write is blocked
    When I write the same content again
    Then the write is allowed

  @integration
  Scenario: Benign content passes when the secret score is low
    Given the Kev stub is running
    And the stub scores write credential probes 0.1
    And the gate plugin is loaded against the stub
    When I write content "just some ordinary source code" to "/tmp/kev-oc-test-benign"
    Then the write is allowed