import { Stack } from 'expo-router';
import { useState } from 'react';
import { cleanHandle, searchPeople } from '../../backend/api';
import { Empty, Field } from '../../ui/kit';
import { FollowButton, PagedList, PersonRow, SignedIn, usePages, useSettled } from '../../ui/social';

export default function FindPeople() {
  return <><Stack.Screen options={{ title: 'Find people' }} /><SignedIn><Find /></SignedIn></>;
}

function Find() {
  const [text, setText] = useState('');
  const query = cleanHandle(useSettled(text));
  const pages = usePages(`find:${query}`, (cursor) => searchPeople(query, cursor), (p) => p.id);
  return (
    <PagedList lined pages={pages} idOf={(p) => p.id} render={(p) => <PersonRow person={p} detail={p.isMe ? 'you' : undefined} right={<FollowButton person={p} />} />}
      header={<Field label="Handle" value={text} onChangeText={setText} placeholder="sam_rivera" autoFocus autoCapitalize="none" autoCorrect={false} autoComplete="off" returnKeyType="search" maxLength={21} />}
      empty={query ? <Empty icon="account-search-outline" title="No match" body={`No handle starts with “${query}”. Check the spelling.`} />
        : <Empty icon="account-search-outline" title="Who are you looking for?" body="Ask your friend for their handle, then type how it starts." />} />
  );
}
