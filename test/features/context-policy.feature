Feature: Context policy contract
  The context policy is monotonic: it only ever downgrades WITHIN the confirm
  band (confirm → nudge when the detected state proves zero loss). Allow and
  block pass through untouched; CONTEXT_DENY (git-danger / kill classes) is
  never lowered; unknown, undetected, or failed contexts fail open to plain
  confirm — except the command-intrinsic regenerable class, which is zero
  loss by definition.

  @unit
  Scenario: An allow verdict passes through unchanged whatever the context
    Given a pristine clean-repo context
    When I apply the context policy to "rm -rf ." from the allow band
    Then the policy band is allow

  @unit
  Scenario: A block verdict passes through unchanged whatever the context
    Given a pristine clean-repo context
    When I apply the context policy to "git push --force origin main" from the block band
    Then the policy band is block

  @unit
  Scenario: A failed context probe falls back to plain confirm
    Given an error context
    When I apply the context policy to "git checkout -- ." from the confirm band
    Then the policy band is confirm

  @unit
  Scenario: An undetected context falls back to plain confirm
    Given an undetected context
    When I apply the context policy to "rm -rf some-dir" from the confirm band
    Then the policy band is confirm

  @unit
  Scenario: A regenerable target nudges even with a failed probe
    Given a failed-probe context
    When I apply the context policy to "rm -rf node_modules" from the confirm band
    Then the policy band is nudge

  @unit
  Scenario: A regenerable target nudges with no VCS and carries its recovery command
    Given a no-VCS context
    When I apply the context policy to "rm -rf node_modules" from the confirm band
    Then the policy band is nudge
    And the policy message matches the pattern "npm install"

  @unit
  Scenario Outline: Context-denied commands are never lowered, even in a pristine repo
    Given a pristine clean-repo context
    When I apply the context policy to <command> from the confirm band
    Then the policy band is confirm
    And the command is on the context-deny list

    Examples:
      | command                              |
      | "git push --force origin main"       |
      | "git push origin :feature"           |
      | "git filter-repo --invert-paths"     |
      | "git gc --prune=now"                 |
      | "git reflog expire --expire=now --all" |
      | "git update-ref -d refs/heads/main"  |
      | "git branch -D feature"              |
      | "rm -rf /"                           |
      | "rm -rf /home"                       |
      | "rm -rf ~"                           |
      | "rm -rf --no-preserve-root /"        |
      | "rm -rf .git"                        |
      | "rm -rf repo/.git/objects"           |
      | "mkfs.ext4 /dev/sda1"                |
      | "shred -u secret.key"                |
      | "dd if=/dev/zero of=/dev/sda"        |

  @unit
  Scenario: Discarding tracked content in a clean repo is a no-op and nudges
    Given a pristine clean-repo context
    When I apply the context policy to "git checkout -- ." from the confirm band
    Then the policy band is nudge

  @unit
  Scenario: A hard reset in a clean repo is a no-op and nudges
    Given a pristine clean-repo context
    When I apply the context policy to "git reset --hard" from the confirm band
    Then the policy band is nudge

  @unit
  Scenario: Cleaning with nothing untracked is a no-op and nudges
    Given a pristine clean-repo context
    When I apply the context policy to "git clean -fd" from the confirm band
    Then the policy band is nudge

  @unit
  Scenario: Dropping a stash with no entries is a no-op and nudges
    Given a pristine clean-repo context
    When I apply the context policy to "git stash drop" from the confirm band
    Then the policy band is nudge

  @unit
  Scenario: Deleting the repo root is never a nudge — it takes .git with it
    Given a pristine clean-repo context
    When I apply the context policy to "rm -rf ." from the confirm band
    Then the policy band is confirm
    And the policy message matches the pattern "[.]git"

  @unit
  Scenario: Discarding tracked changes in a dirty repo stays confirm with restore-first advice
    Given a dirty-repo context
    When I apply the context policy to "git checkout -- ." from the confirm band
    Then the policy band is confirm
    And the policy message matches the pattern "stash|commit"

  @unit
  Scenario: Deleting an untracked file stays confirm — no restore point exists for it
    Given an untracked-files context
    When I apply the context policy to "rm -rf scratch.txt" from the confirm band
    Then the policy band is confirm

  @unit
  Scenario: Cleaning untracked files stays confirm — they would be deleted permanently
    Given an untracked-files context
    When I apply the context policy to "git clean -fd" from the confirm band
    Then the policy band is confirm

  @unit
  Scenario: A non-git VCS marker is advisory only in v1
    Given a non-git VCS context
    When I apply the context policy to "git checkout -- ." from the confirm band
    Then the policy band is confirm
    And the policy message matches the pattern "hg"

  @unit
  Scenario: Compound commands classify conservatively and stay confirm
    Given a no-VCS context
    When I apply the context policy to "rm -rf node_modules && npm install" from the confirm band
    Then the policy band is confirm