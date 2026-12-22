import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Pressable, TextInput, View, type FlatList } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addComment, deleteComment, getPost, LIMITS, listCheers, listComments, type Comment, type Post } from '../../backend/api';
import { boundsOf } from '../../core/geo';
import { agoText, decodePieces, plural } from '../../features/social';
import { Avatar, CheerButton, HeaderMenu, HiddenNotice, More, openPerson, PagedList, PersonRow, postMenu, PostNumbers, postWhen, Problem, SignedIn, useAction, useOne, usePages } from '../../ui/social';
import { Empty, Icon, IconButton, Loading, Row, Screen, T } from '../../ui/kit';
import { MapView } from '../../ui/MapView';
import { radius, space, SPORT_ICON, useTheme } from '../../ui/theme';
import { useNow } from '../(tabs)/index';

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <><Stack.Screen options={{ title: 'Activity' }} /><SignedIn><Loaded key={id} id={id} /></SignedIn></>;
}

function Loaded({ id }: { id: string }) {
  const { data: post, error, reload } = useOne(`post:${id}`, () => getPost(id));
  if (!post) return <Screen>{error ? <Problem error={error} onRetry={() => void reload()} /> : <Loading />}</Screen>;
  const leave = () => { if (router.canGoBack()) router.back(); else router.replace('/people' as Href); };
  return <><HeaderMenu {...postMenu(post, leave)} /><Detail post={post} /></>;
}

function Detail({ post }: { post: Post }) {
  const { c } = useTheme();
  const now = useNow();
  const headerHeight = useHeaderHeight();
  const list = useRef<FlatList<Comment>>(null);
  const jump = useRef(false);
  const [cheers, setCheers] = useState(false);
  const pages = usePages(`comments:${post.id}`, (cursor) => listComments(post.id, cursor), (x) => x.id);
  // A new comment belongs at the end, which may not have been loaded yet.
  const [sent, setSent] = useState<Comment[]>([]);
  const shown = useMemo(() => {
    if (!pages.items) return undefined;
    const known = new Set(pages.items.map((x) => x.id));
    return [...pages.items, ...(pages.more ? sent.filter((x) => !known.has(x.id)) : [])];
  }, [pages.items, pages.more, sent]);

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={{ flex: 1, backgroundColor: c.bg }}>
      <PagedList lined footer listRef={list} pages={{ ...pages, items: shown }} idOf={(x) => x.id}
        onContentSizeChange={() => { if (jump.current) { jump.current = false; list.current?.scrollToEnd({ animated: true }); } }}
        render={(x) => <CommentRow comment={x} now={now} onDeleted={() => setSent((old) => old.filter((y) => y.id !== x.id))} />}
        header={<Top post={post} onCheers={() => setCheers(true)} />}
        empty={<Empty icon="comment-outline" title="No comments yet" body={post.isMine ? 'Comments from others appear here.' : 'Say something nice.'} />} />
      <Composer postId={post.id} onSent={(x) => { jump.current = true; setSent((old) => [...old, x]); }} />
      {/* Outside the list of comments: a list inside a list does not scroll. */}
      <Modal visible={cheers} animationType="slide" onRequestClose={() => setCheers(false)}>
        {cheers ? <Cheers postId={post.id} onClose={() => setCheers(false)} /> : null}
      </Modal>
    </KeyboardAvoidingView>
  );
}

function Top({ post: p, onCheers }: { post: Post; onCheers: () => void }) {
  const map = useMemo(() => {
    const pieces = decodePieces(p.pieces);
    return pieces.length ? { lines: [{ id: 'route', pieces, width: 5 }], fit: boundsOf(pieces.flat()) } : null;
  }, [p.pieces]);
  return (
    <>
      <PersonRow person={p.author} detail={postWhen(p)} />
      {p.hidden ? <HiddenNotice /> : null}
      <Row gap={space.s} style={{ alignItems: 'flex-start' }}>
        <View style={{ paddingTop: 4 }}><Icon name={SPORT_ICON[p.sport]} tone="brand" size={26} /></View>
        <T v="title" accessibilityRole="header" style={{ flex: 1 }}>{p.title}</T>
      </Row>
      {map ? (
        <View style={{ gap: space.xs }}>
          <MapView style={{ height: 260, borderRadius: radius.l }} lines={map.lines} fit={map.fit} fitKey={p.id} label={`Map of ${p.title}`} />
          <T v="small" tone="faint">Parts of the route can be hidden, such as the start and end. The numbers are then a close estimate.</T>
        </View>
      ) : null}
      <PostNumbers post={p} />
      {p.notes ? <T selectable>{p.notes}</T> : null}
      {p.isMine ? <T v="small" tone="soft">{p.audience === 'public' ? 'Everyone who is signed in can see this.' : 'Your followers can see this.'}</T> : null}
      <Row gap={space.s}>
        <CheerButton post={p} />
        {p.cheers ? (
          <Pressable accessibilityRole="button" onPress={onCheers} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: space.m, opacity: pressed ? 0.6 : 1 })}>
            <T v="small" tone="brand" style={{ fontWeight: '600' }}>See who cheered</T>
          </Pressable>
        ) : null}
      </Row>
      <T v="heading" accessibilityRole="header">{p.comments ? plural(p.comments, 'comment') : 'Comments'}</T>
    </>
  );
}

function Cheers({ postId, onClose }: { postId: string; onClose: () => void }) {
  const pages = usePages(`cheers:${postId}`, (cursor) => listCheers(postId, cursor), (p) => p.id);
  return (
    <PagedList top lined pages={pages} idOf={(p) => p.id} render={(p) => <PersonRow person={p} onPress={() => { onClose(); openPerson(p); }} />}
      header={(
        <Row>
          <T v="title" accessibilityRole="header" style={{ flex: 1 }}>Cheers</T>
          <IconButton name="close" label="Close" onPress={onClose} />
        </Row>
      )}
      empty={<Empty icon="party-popper" title="No Cheers yet" body="Whoever cheers is listed here." />} />
  );
}

function CommentRow({ comment: x, now, onDeleted }: { comment: Comment; now: number; onDeleted: () => void }) {
  const [, act] = useAction();
  const go = async () => { if (await act(() => deleteComment(x.id))) onDeleted(); };
  const remove = () => Alert.alert('Delete this comment?', 'This cannot be undone.', [
    { text: 'Keep it', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void go() },
  ]);
  return (
    <Row gap={space.s} style={{ alignItems: 'flex-start', paddingVertical: space.xs }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Profile of ${x.author.name}`} onPress={() => openPerson(x.author)} style={{ width: 44, height: 44, justifyContent: 'center' }}>
        <Avatar name={x.author.name} size={36} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <T v="small"><T v="small" style={{ fontWeight: '600' }}>{x.author.name}</T><T v="small" tone="soft">{`  ${agoText(x.createdAt, now)}`}</T></T>
        <T selectable>{x.body}</T>
        {x.hidden ? <T v="small" tone="warn">Only you can see this. We hid it because it seems to break the community rules.</T> : null}
      </View>
      <More label={`More options for the comment by ${x.author.name}`} about={x.isMine ? undefined : { kind: 'comment', id: x.id, by: x.author }}
        options={x.canDelete ? [{ icon: 'trash-can-outline', title: 'Delete comment', onPress: remove }] : []} />
    </Row>
  );
}

function Composer({ postId, onSent }: { postId: string; onSent: (c: Comment) => void }) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [busy, act] = useAction();
  const ready = !!text.trim() && !busy;
  const send = () => void act(async () => {
    const x = await addComment(postId, text);
    setText('');
    onSent(x);
  });
  return (
    <View style={{ backgroundColor: c.card, borderTopWidth: 1, borderColor: c.line, paddingHorizontal: space.m, paddingTop: space.s, paddingBottom: space.s + inset.bottom }}>
      <Row gap={space.s} style={{ alignItems: 'flex-end', width: '100%', maxWidth: 720, alignSelf: 'center' }}>
        <TextInput accessibilityLabel="Your comment" placeholder="Write a comment" placeholderTextColor={c.faint} value={text} onChangeText={setText} multiline maxLength={LIMITS.comment}
          style={{ flex: 1, minHeight: 44, maxHeight: 120, borderRadius: radius.m, borderWidth: 1, borderColor: c.line, color: c.ink, fontSize: 16, paddingHorizontal: space.m, paddingVertical: 10 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Send comment" accessibilityState={{ disabled: !ready, busy }} disabled={!ready} onPress={send}
          style={{ width: 44, height: 44, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', backgroundColor: ready ? c.brand : c.sunken }}>
          <Icon name="send" size={20} tone={ready ? 'onBrand' : 'faint'} />
        </Pressable>
      </Row>
    </View>
  );
}
