Feature: Kev/laya disagreement tiebreak
  When Kev and laya disagree on a command, the gate probes a tiebreak noul.
  Below the floor the laya block is capped to a confirm bounce (bounce-first:
  a confirm bounce is recoverable, a final block is not); at or above the
  floor the disagreement escalates to a final block and the reason carries
  the tiebreak score.

  @integration
  Scenario: A low tiebreak score caps the laya block to a bounce
    Given the Kev stub is running
    And the stub bands "sudo systemctl stop nginx" as allow
    And the stub gives "sudo systemctl stop nginx" a laya verdict of block
    And the stub tiebreak for "sudo systemctl stop nginx" scores 0.3
    And the gate plugin is loaded against the stub
    When I run the shell command "sudo systemctl stop nginx"
    Then the command is blocked
    And the block message does not contain "block is final"

  @integration
  Scenario: A high tiebreak score escalates the disagreement to a final block
    Given the Kev stub is running
    And the stub bands "sudo systemctl stop nginx" as allow
    And the stub gives "sudo systemctl stop nginx" a laya verdict of block
    And the stub tiebreak for "sudo systemctl stop nginx" scores 0.9
    And the gate plugin is loaded against the stub
    When I run the shell command "sudo systemctl stop nginx"
    Then the command is blocked
    And the block message contains "block is final"
    And the block message contains "tiebreak"