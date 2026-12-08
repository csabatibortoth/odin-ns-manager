# pihole-import

A plugin that takes over the **local DNS records** of a Pi-hole: the names of the router, the NAS, the
printer, and their aliases. You upload the backup that Pi-hole makes, see what would happen, and then import.

Version 0.2.1. For backups of **Pi-hole 6**. No dependencies.

## Using it

1. **Get the backup from Pi-hole**: *Settings > Teleporter > Backup*. It is a file like
   `pi-hole_<host>_teleporter_<date>.zip`.
2. **Enable the plugin**: add `pihole-import` to *Plugins that run* (Settings, group Plugins), or set
   `ODIN_PLUGINS_ENABLED=pihole-import`, and restart the server. Only administrators see it.
3. **Create your zone first**, if your local names belong to one (for example `home.example`), see below.
4. **In the menu** open *Plugins > Import from Pi-hole*, choose the file and press **Preview**. Nothing is
   written yet: the page shows what was found, what would be created, and what would be refused and why.
5. Press **Import**.

![The preview of an import](preview.png)

## What becomes what

| In Pi-hole (`pihole.toml`) | Here |
| --- | --- |
| Local DNS records (`dns.hosts`), IPv4 | `A` records; one for each name of a line |
| Local DNS records (`dns.hosts`), IPv6 | `AAAA` records |
| Local CNAME records (`dns.cnameRecords`) | `CNAME` records, with their TTL when they have one |

**Zones.** A record whose name falls inside a zone of this server goes into that zone. Every other record
becomes a *standalone record*. A standalone record inside a zone is never answered, so create the zone
**before** the import. The plugin does not create zones.

**What is here already** is kept by default, and importing the same file twice creates nothing the second
time. *Update it from the backup* overwrites the TTL of records that exist and switches them on. Nothing is
ever deleted, and there is no undo: take a backup on the *Backup* page first if the server already has data.

The server checks every record as it checks one that you type. A refused record (for example a CNAME beside
another record of the same name) is listed, and the others are imported.

## What is not imported

Only DNS records move over. Block lists, allowed and denied domains, groups, clients, DHCP leases, upstream
servers and all other settings of Pi-hole are **not** imported. Backups of **Pi-hole 5** (`.tar.gz`) are not
supported.

## The file

The backup is read in memory and forgotten; nothing from it is written to the log. Of the archive only
`etc/pihole/pihole.toml` is read. The size of an upload is limited like any import
(`FREYA_IMPORT_MAX_SIZE_MB`), and a backup with more than 10000 records is refused.
