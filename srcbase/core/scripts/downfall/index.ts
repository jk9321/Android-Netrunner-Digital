import { downfallCorpAgendasScripts } from './corp/agendas';
import { downfallCorpAssetsScripts } from './corp/assets';
import { downfallCorpIceScripts } from './corp/ice';
import { downfallCorpIdentitiesScripts } from './corp/identities';
import { downfallCorpOperationsScripts } from './corp/operations';
import { downfallCorpUpgradesScripts } from './corp/upgrades';
import { downfallRunnerEventsScripts } from './runner/events';
import { downfallRunnerHardwareScripts } from './runner/hardware';
import { downfallRunnerIdentitiesScripts } from './runner/identities';
import { downfallRunnerProgramsScripts } from './runner/programs';
import { downfallRunnerResourcesScripts } from './runner/resources';

/** The downfall script files, for SCRIPT_GROUPS in src/core/scripts/index.ts. */
export const downfallScriptGroups = {
  downfallCorpAgendasScripts,
  downfallCorpAssetsScripts,
  downfallCorpIceScripts,
  downfallCorpIdentitiesScripts,
  downfallCorpOperationsScripts,
  downfallCorpUpgradesScripts,
  downfallRunnerEventsScripts,
  downfallRunnerHardwareScripts,
  downfallRunnerIdentitiesScripts,
  downfallRunnerProgramsScripts,
  downfallRunnerResourcesScripts,
};
