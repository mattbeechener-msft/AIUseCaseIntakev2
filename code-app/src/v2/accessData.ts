import { WhoAmIService } from '../generated/services/WhoAmIService';
import { RetrieveUserPrivilegesService } from '../generated/services/RetrieveUserPrivilegesService';
import { GUID } from './data';
import { accessFromPrivileges, type DomainAccess } from './access';

export async function loadAccess(): Promise<DomainAccess> {
  const identity = await WhoAmIService.WhoAmI();
  if (!identity.success) throw new Error(identity.error?.message ?? 'Could not verify the signed-in Dataverse identity.');
  const userId = identity.data.UserId;
  if (typeof userId !== 'string' || !GUID.test(userId)) throw new Error('Dataverse returned an invalid user identity.');
  const result = await RetrieveUserPrivilegesService.RetrieveUserPrivileges(userId);
  if (!result.success) throw new Error(result.error?.message ?? 'Could not read effective domain privileges.');
  const privileges = result.data.RolePrivileges;
  if (!Array.isArray(privileges)) throw new Error('Dataverse did not return the expected effective privilege collection.');
  const names = privileges.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object' || !('PrivilegeName' in entry) || typeof entry.PrivilegeName !== 'string') throw new Error('A Dataverse privilege response has no valid name; access was not guessed.');
    return entry.PrivilegeName;
  });
  return accessFromPrivileges(userId, names);
}
