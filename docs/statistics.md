# Statistics

What each page shows and how the numbers are worked out.

## Where the data comes from

`npm run fetch-metadata` downloads one file,
[`report.json`](https://jenkins-infra.github.io/metadata-plugin-modernizer/report.json), into
`public/data/`. It is generated from the per-run records that the
[Plugin Modernizer tool](https://github.com/jenkins-infra/plugin-modernizer-tool) pushes to
[metadata-plugin-modernizer](https://github.com/jenkins-infra/metadata-plugin-modernizer). The site is
static, so figures are as fresh as the last fetch — the dashboard shows the report's own timestamp.

A **migration** is one recipe applied to one plugin on one run. A plugin normally has many, and the
same recipe can be applied to it more than once, so migration counts are counts of records rather than
of plugins.

## Dashboard

Totals for plugins, migrations and failures, taken straight from the report. Successes are added up from
the recipes, because the report also counts migrations with no recorded outcome as successful.

- **Migration Status** — successes, failures and, as **Other**, migrations with no recorded
  outcome. Percentages are each slice's share of all migrations.
- **Recipe Performance** — the ten recipes with the **most applications**, ordered by volume.
  Each bar includes successes, failures and applications with no recorded outcome (**Other**).
- **Migration Timeline** — successes and failures per month. Months with no migrations show as empty.
- **Migration Tags** — how often each tag appears. A migration can carry several, so the counts add up
  to more than the number of migrations.
- **Recipes with Most Failures** — up to eight recipes with their success and failure counts.

A summary line at the bottom shows the overall success rate, the number of recipes, and the pull
request totals from the report: all, open, merged and closed. The success rate leaves out migrations with
no recorded outcome, like the recipe rates below.

## Plugins

The list covers plugins with at least one migration recorded, searchable by name and filterable by four
cards. _All Passed_ and _All Failed_ mean exactly that. Plugins with mixed results are _Mostly Passed_
when under half their migrations failed, and _Mostly Failed_ at half or more.

A plugin is shown as **Not Reported** if any one of its migrations has no recorded outcome, whatever the
others did.

Each plugin's own page adds a monthly timeline of successes and failures, a per-recipe breakdown, its
pull requests, its failed migrations, the full migration history with diff sizes and CI results, and a
copy-ready `plugin-modernizer` command. A **Raw Data** section at the bottom previews the plugin's
migrations as JSON and offers them as a download, along with a CSV of the failed migrations when there
are any. Note that the plugin version and branch in the header come from the first migration that
records them, while the last-updated date is the most recent.

The plugin page header uses shorter names for the same statuses as the list:

| List            | Plugin page |
| --------------- | ----------- |
| _All Passed_    | Modernized  |
| _Mostly Passed_ | Partial     |
| _Mostly Failed_ | Partial     |
| _All Failed_    | Failed      |
| _Not Reported_  | Unknown     |

**"Modernized" on a plugin page means every migration in the report succeeded.** It does not mean the
plugin is on the latest parent, baseline or dependencies.

## Recipes

Each recipe's success rate is its successful applications divided by the applications that **recorded
an outcome**, and recipes are grouped into high (80% or above), medium (50–79%) and low (under 50%).
Applications with no recorded outcome are left out of the denominator — `migrationStatus` was only
added to the metadata in June 2025, so records from before then carry no outcome at all.

Search matches the short recipe name — the part after the last dot — which is also what the list
displays. The full id appears on hover.

A recipe's own page adds its outcome split, including an **Other** slice for applications with no
recorded outcome, a monthly timeline, a copy-ready `plugin-modernizer` command, and every plugin it was
applied to. Those rows are applications, so a plugin the recipe ran against twice appears twice. A
**Failed Plugins** table below lists the failed applications, most recent first. The number in each
table's title counts every plugin once.

## Migrations are not pull requests

By default, re-running a recipe leaves an open pull request unchanged and doesn't open a new one
(`--on-duplicate-pr` changes this), and failed runs often have no pull request, so migration counts are
higher than pull request counts. Compare the pull request totals in the dashboard's summary line with
its migration total to see the gap.
