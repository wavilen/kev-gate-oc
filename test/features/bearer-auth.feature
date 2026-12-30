Feature: Bearer authentication for hosted providers
  Hosted Kev/laya providers demand a bearer token. The plugin sends an
  Authorization header only when a token is configured — literal env,
  env-var indirection, or token file — and never leaks the token value into
  warnings. A rejected token (401) degrades the gate fail-open instead of
  failing closed. Every scenario runs a child against a fresh auth stub that
  records the last header and body it saw; the parent asserts what arrived.

  Background:
    Given the stub requires the bearer token "test-token-123"

  @integration
  Scenario: A literal token is sent to Kev
    Given laya is unreachable
    And the child is configured with the Kev token "test-token-123"
    When I run the child check "bearer-ok"
    Then the child check exits 0
    And the Kev stub saw the header "Bearer test-token-123"

  @integration
  Scenario: A token read from a file is sent to Kev
    Given laya is unreachable
    And the child is configured with the Kev token from a file holding "test-token-123"
    When I run the child check "bearer-ok"
    Then the child check exits 0
    And the Kev stub saw the header "Bearer test-token-123"

  @integration
  Scenario: A rejected token degrades the gate without leaking the value
    Given laya is unreachable
    And the child is configured with the Kev token "wrong-token-value"
    When I run the child check "bearer-bad"
    Then the child check exits 0
    And the Kev stub saw the header "Bearer wrong-token-value"

  @integration
  Scenario: No token configured sends no Authorization header
    Given laya is unreachable
    And the child is configured with no Kev token
    When I run the child check "bearer-unset"
    Then the child check exits 0
    And the Kev stub saw no Authorization header

  @integration
  Scenario: The laya side authenticates with its own token
    Given Kev is unreachable
    And the child is configured with the laya token "test-token-123"
    When I run the child check "bearer-laya"
    Then the child check exits 0
    And the laya stub saw the header "Bearer test-token-123"

  @integration
  Scenario: A configured model is passed through in the request body
    Given laya is unreachable
    And the child is configured with the Kev token "test-token-123"
    And the child is configured with the Kev model "other-system1-model"
    When I run the child check "bearer-ok"
    Then the child check exits 0
    And the Kev stub request body has model "other-system1-model"

  @integration
  Scenario: An unset model adds no model field to the request body
    Given laya is unreachable
    And the child is configured with the Kev token "test-token-123"
    And the child is configured with no Kev model
    When I run the child check "bearer-ok"
    Then the child check exits 0
    And the Kev stub request body has no model field

  @integration
  Scenario: A token named by another env var is sent to Kev
    Given laya is unreachable
    And the child is configured with the Kev token from env var "SELFTEST_SHARED_KEY" holding "test-token-123"
    When I run the child check "bearer-ok"
    Then the child check exits 0
    And the Kev stub saw the header "Bearer test-token-123"