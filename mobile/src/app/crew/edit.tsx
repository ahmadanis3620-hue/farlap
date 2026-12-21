import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { getCrew, updateCrew } from '../../backend/api';
import { Loading, Screen } from '../../ui/kit';
import { Problem, SignedIn, useOne } from '../../ui/social';
import { CrewForm } from './new';

export default function EditCrew() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <><Stack.Screen options={{ title: 'Edit Crew' }} /><SignedIn><Edit id={id} /></SignedIn></>;
}

function Edit({ id }: { id: string }) {
  const { data: crew, error, reload } = useOne(`crew:${id}`, () => getCrew(id));
  if (!crew) return <Screen>{error ? <Problem error={error} onRetry={() => void reload()} /> : <Loading />}</Screen>;
  return <CrewForm start={crew} button="Save" onSave={async (c) => {
    await updateCrew(id, c);
    if (router.canGoBack()) router.back();
    else router.replace(`/crew/${id}` as Href);
  }} />;
}
