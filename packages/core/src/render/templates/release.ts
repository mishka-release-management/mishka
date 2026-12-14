/** The release parent issue. */
export const release = {
  frame: `## Release {{version}}

The record of this release. Mishka rewrites only its own sections, so notes added outside them stay.
`,
  summary: `### Summary

- **Version:** {{version}}
- **Release ID:** {{releaseId}}
- **Environments:** {{environments}}
- **Prechecks:** {{#prechecks}}#{{.}}{{/prechecks}}{{^prechecks}}not created yet{{/prechecks}}
- **Deploy:** {{#deploy}}#{{.}}{{/deploy}}{{^deploy}}not created yet{{/deploy}}
- **Testing:** {{#testing}}#{{.}}{{/testing}}{{^testing}}not created yet{{/testing}}
`,
  repos: `### Repositories

| Repository | SHA | Status | Changes |
| --- | --- | --- | --- |
{{#repos}}
| {{name}} ({{fullName}}) | \`{{shortSha}}\` | {{status}} | {{#compareUrl}}[compare]({{.}}){{/compareUrl}}{{^compareUrl}}—{{/compareUrl}} |
{{/repos}}
`,
  gates: `### Gates: {{name}}

{{#gates}}
{{#signoff}}
- [ ] <!-- mishka:item {{{id}}} {{fingerprint}} --> Sign-off by {{#approvers}}{{lead}}{{login}}{{/approvers}}{{#waiver}} (waived: {{.}}){{/waiver}}
{{/signoff}}
{{^signoff}}
- **{{label}}:** {{outcome}}{{#summary}}: {{.}}{{/summary}}
{{/signoff}}
{{/gates}}
{{^gates}}
No gates.
{{/gates}}
`,
  backmerge: `### Post-release backmerge

{{#items}}
- [ ] <!-- mishka:item {{{id}}} {{fingerprint}} --> {{text}}
{{/items}}
`,
};
