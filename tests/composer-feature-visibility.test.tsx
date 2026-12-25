import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { UserFeature } from '@/lib/features';
vi.mock('@/components/providers', () => ({ useToast: () => () => {} }));
vi.mock('@/components/AttachmentPicker', () => ({ AttachmentPicker: () => <button>Fixture attachment</button> }));
import { Composer } from '@/components/chat/Composer';
import { EmptyState } from '@/components/chat/EmptyState';
import { Landing } from '@/components/landing/Landing';
const feature = (key: string, state: UserFeature['state']): UserFeature => ({ key, state, label: key, description: '', icon: '', enabled: state === 'active', visible: state !== 'hidden', coming_soon: state === 'coming_soon', min_plan: 'free', sort_order: 1, config: {} });
const render = (features: UserFeature[]) => renderToStaticMarkup(<Composer value="" onChange={()=>{}} onSend={()=>{}} onStop={()=>{}} busy={false} features={features} onUnavailable={()=>{}} onToggleCall={()=>{}}/>);
describe('visible active composer controls', () => {
  it('does not expose hidden file and voice controls or enable disabled voice', () => {
    for (const state of ['hidden', 'locked_plan', 'coming_soon'] as const) {
      const html = render([feature('voice_input', state), feature('file_upload', 'hidden')]);
      expect(html).not.toContain('Dictate prompt');
      expect(html).not.toContain('Start voice call');
      expect(html).not.toContain('Attach files');
    }
  });
  it('retains voice type and call when explicitly active', () => {
    const html = render([feature('voice_input', 'active')]);
    expect(html).toContain('Dictate prompt');
    expect(html).toContain('Start voice call');
  });
  it('keeps the landing and empty chat heading readable before any browser animation', () => {
    const empty = renderToStaticMarkup(<EmptyState onSend={()=>{}}/>);
    const landing = renderToStaticMarkup(<Landing features={[]}/>);
    expect(empty).toContain('What can I help you with?');
    expect(empty).not.toContain('opacity:0');
    expect(landing).toContain('One beautiful place.');
    expect(landing).not.toContain('opacity:0');
  });
});
