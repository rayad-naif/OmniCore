import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  initials,
  renderParts,
  type ChatMessage,
} from './TeamChatSection';

const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'a',
  channel_id: 'c',
  agent_id: 'u1',
  parent_id: null,
  author: 'Sam',
  body: 'hi',
  mentions: [],
  mention_all: false,
  attachments: [],
  reply_count: 0,
  reactions: [],
  edited_at: null,
  deleted_at: null,
  created_at: '2027-01-01T00:00:00Z',
  ...over,
});

describe('team chat', () => {
  it('applies new, reply, edit, delete and reaction events', () => {
    let list = [msg({})];
    list = applyEvent(list, {
      type: 'message',
      channel_id: 'c',
      message: msg({ id: 'b' }),
    });
    expect(list.map((m) => m.id)).toEqual(['a', 'b']);
    list = applyEvent(list, {
      type: 'message',
      channel_id: 'c',
      message: msg({ id: 'b' }),
    });
    expect(list).toHaveLength(2); // no duplicates
    list = applyEvent(list, {
      type: 'message',
      channel_id: 'c',
      message: msg({ id: 'r1', parent_id: 'a' }),
    });
    expect(list[0].reply_count).toBe(1);
    list = applyEvent(list, {
      type: 'edit',
      channel_id: 'c',
      message: msg({ id: 'a', body: 'hello', edited_at: 'x' }),
    });
    expect(list[0].body).toBe('hello');
    list = [
      { ...list[0], reactions: [{ emoji: '👍', count: 1, mine: true }] },
      list[1],
    ];
    list = applyEvent(list, {
      type: 'reaction',
      channel_id: 'c',
      message: msg({
        id: 'a',
        reactions: [
          { emoji: '👍', count: 2, mine: false },
          { emoji: '🎉', count: 1, mine: true },
        ],
      }),
    });
    expect(list[0].reactions).toEqual([
      { emoji: '👍', count: 2, mine: true },
      { emoji: '🎉', count: 1, mine: false },
    ]);
    list = applyEvent(list, {
      type: 'delete',
      channel_id: 'c',
      message: msg({ id: 'b' }),
    });
    expect(list[1].deleted_at).toBeTruthy();
    expect(list[1].body).toBe('');
  });

  it('makes avatar initials', () => {
    expect(initials('Olivia Owner')).toBe('OO');
    expect(initials('Sam')).toBe('SA');
    expect(initials(null)).toBe('?');
  });

  it('highlights mentions of known names and @channel', () => {
    expect(renderParts('Hi @Sara Khan and @channel!', ['Sara Khan'])).toEqual([
      { text: 'Hi ', mention: false },
      { text: '@Sara Khan', mention: true },
      { text: ' and ', mention: false },
      { text: '@channel', mention: true },
      { text: '!', mention: false },
    ]);
    expect(renderParts('email me@x.com', [])).toEqual([
      { text: 'email me@x.com', mention: false },
    ]);
  });
});
