# Paused Railway projects

Paused on 2026-11-30 by stopping each running deployment. Projects, services, and volumes were not deleted. WeatherEdge and both TailEdge projects were not changed.

Disk for the Postgres volumes can still bill a small amount. Compute for these services is stopped. Nothing here turns itself back on.

## CryptoEdge

Project `cryptoedge`, id `92c0284c-547e-4c1b-a14a-6a2a882878ff`.

Stopped services: `cryptoedge-app`, `Postgres`.

Bring it back from the Railway dashboard by choosing Redeploy on each of those two services, or:

```bash
railway redeploy --project 92c0284c-547e-4c1b-a14a-6a2a882878ff --environment production --service cryptoedge-app --yes
railway redeploy --project 92c0284c-547e-4c1b-a14a-6a2a882878ff --environment production --service Postgres --yes
```

## Augen Scanner

Project `augen-scanner`, id `e59126d7-e5c5-40f7-90fc-a4b93cb148db`.

Stopped services: `analyst-api`, `Postgres`, `pinning-web`, `web`, `pinning-worker`. `cron-daily` and `cron-retry` were already stopped. `worker` had no deployment.

The two cron schedules were cleared so they cannot start a later run:

| Service | Previous schedule |
|---|---|
| cron-daily | `35 4 * * 2-6` |
| cron-retry | `35 8 * * 2-6` |

Redeploy the stopped services, then set those two schedules back in the service settings before expecting the weekday jobs.

```bash
for service in analyst-api Postgres pinning-web web pinning-worker cron-daily cron-retry; do
  railway redeploy --project e59126d7-e5c5-40f7-90fc-a4b93cb148db --environment production --service "$service" --yes
done
```
