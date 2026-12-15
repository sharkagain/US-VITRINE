import { Store } from '../server/database';
import { SabyClient } from '../server/saby/client';
import { SabyService } from '../server/saby/service';
import { adoptSavedCatalogue } from '../server/saby/adopt';
import { SabyError } from '../server/saby/contracts';
const store = new Store(process.env.DATA_DIR ?? '/data');
try {
  const service = new SabyService(store, new SabyClient(undefined));
  console.log(
    JSON.stringify(
      await adoptSavedCatalogue(
        service,
        '/seed',
        process.env.BACKUP_DIR ?? '/backups',
      ),
    ),
  );
} catch (e) {
  console.error(
    JSON.stringify({
      error: e instanceof SabyError ? e.code : 'adoption_failed',
      backupLocation: process.env.BACKUP_DIR ?? '/backups',
    }),
  );
  process.exitCode = 1;
} finally {
  store.close();
}
