## Release 1.4.0

The record of this release. Mishka rewrites only its own sections, so notes added outside them stay.

<!-- mishka:begin release:summary -->
### Summary

- **Version:** 1.4.0
- **Release ID:** rel/1.4.0
- **Environments:** uat → prod
- **Prechecks:** #101
- **Deploy:** #102
- **Testing:** #103
<!-- mishka:end release:summary -->
<!-- mishka:begin release:repos -->
### Repositories

| Repository | SHA | Status | Changes |
| --- | --- | --- | --- |
| api (acme/api) | `4f9c2d1` | changed | [compare](https://github.com/acme/api/compare/main...develop) |
| web (acme/web) | `9ab1c2d` | changed | [compare](https://github.com/acme/web/compare/main...develop) |
| worker (acme/worker) | `0d1e2f3` | unchanged | — |
<!-- mishka:end release:repos -->
<!-- mishka:begin gates:uat -->
### Gates: uat

- [ ] <!-- mishka:item gate:uat:signoff dee4831a0683 --> Sign-off by @&#8205;blaise or @&#8205;po-handle
<!-- mishka:end gates:uat -->
<!-- mishka:begin gates:prod -->
### Gates: prod

- **Change request approved:** passed: CR-123 approved
- [ ] <!-- mishka:item gate:prod:signoff f1de445dd8b2 --> Sign-off by @&#8205;blaise
<!-- mishka:end gates:prod -->