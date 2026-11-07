# Issue tracker: GitHub

Issues and specs live in kryoware/notifly-server on GitHub.

Use the gh CLI from this repository:

- Create: gh issue create --title "..." --body-file <file>
- Read: gh issue view <number> --comments
- List: gh issue list --state open
- Label: gh issue edit <number> --add-label "<label>"
- Comment: gh issue comment <number> --body-file <file>
- Close: gh issue close <number>

When a skill says to publish to the issue tracker, create a GitHub issue.
When it says to fetch a ticket, read the issue and its comments.

PRs as a request surface: no.
