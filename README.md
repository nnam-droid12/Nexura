# Nexura

Nexura helps automotive suppliers handle **quality escapes** (bad parts that reached a customer) inside Jira Service Management.

When a customer emails a complaint, Nexura:
- reads the part, lot, quantity and defect from the email, and the barcodes from box-label photos
- works out which lots are suspect and where those parts are now
- starts the customer's deadlines (containment, interim 8D, final 8D)
- shows the effect on the customer's scorecard and whether the defect has happened before
- posts an internal brief and creates the containment tasks
- keeps the 8D record, and can block closing a complaint until the 8D is complete

All of this uses fixed, tested rules, with no AI. The Nexura Quality Agent (Rovo) answers questions using the same results.

## Install

**[Install Nexura on your Jira site](https://developer.atlassian.com/console/install/ca4be5b9-3225-4f7e-8956-84e364a814dc?signature=AYABeJNpn%2BIJHVvDIWl1Mm9lUbsAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBmhjzwqert7E5Jb4Jq%2FCG8QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDM%2F02RvdD6fHjq5MNAIBEIA79h%2FVZ3sf1tCSLnbJMtEIHMPQ0mxmvXK2t8aon%2FPQOP7qRmi7YT2j3Zo2zrPQ883c2d6RgfQsuM0pvBQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgG8mdWEnN2oyeNJxiXF3zUaAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMm6BbXwwGva9bMBzXAgEQgDtr5aApzbc5ypbyOtyw2NdAuDxZYy17Lw6TVjCpGu0xfylNndzeT7rZSPBFq0X4Luy8RSzFXvuFgCRFsgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfcBleGd9Nrj66QhqUKENx0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw6Iw7k32pSOayb5YUCARCAO%2BWf%2BPuJK%2BuioE1VS9%2BZJJ9FR%2F90shq9%2BZOKtNS1d263GtrsgUK0AqF%2FiyFWTe7qygbYEZ%2BLElNvc1%2FHAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFzgKoZxJDWzdRVE7a5ao%2Fv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKnYtUK95Ix21uEMfDFtZj1b2CHjGIYqp1mrYAfqcAVKoeYbbzEolEIvQP4LnrqFtIdSo2tSyXg%2B4Rhg5gIOPZI3NY%3D&product=jira)** (Jira Cloud, site admin required). Nexura runs entirely on Atlassian (Runs on Atlassian): no external services.

The link installs the production version, which may be older than this code.

Then open **Apps > Nexura > Settings > Quality demo**, choose a service project, load the Kelbrook world and create the sample complaint. The demo companies are fictional.

## Develop

`npm ci`, `npm run build -w @nexura/core`, `npm run typecheck`, `npm test`. See [docs/PLAN.md](docs/PLAN.md) and [docs/PROGRESS.md](docs/PROGRESS.md).
