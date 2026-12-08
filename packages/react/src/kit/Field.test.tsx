// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Checkbox, Field, Input, Select, Textarea } from './index.js';
import { joinIds } from './Field.js';

afterEach(cleanup);

describe('Field + Input', () => {
  it('labels the control and links hint and error through aria-describedby', () => {
    render(
      <Field label="Email" hint="We never share it" error="Required">
        <Input type="email" name="email" />
      </Field>,
    );
    const input = screen.getByLabelText('Email');
    expect(input.tagName).toBe('INPUT');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids).toHaveLength(2);
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual(['We never share it', 'Required']);
    expect(input.className).toContain('sb-control--invalid');
  });

  it('the error lands in a live region that was already there (one inserted with its text is often not announced: AUD-20)', () => {
    const { container, rerender } = render(
      <>
        <Field label="Email">
          <Input />
        </Field>
        <Checkbox label="Terms" />
      </>,
    );
    const regions = Array.from(container.querySelectorAll('[aria-live="polite"]'));
    expect(regions).toHaveLength(2);
    for (const region of regions) expect(region.textContent).toBe('');
    rerender(
      <>
        <Field label="Email" error="Required">
          <Input />
        </Field>
        <Checkbox label="Terms" error="Accept them" />
      </>,
    );
    // Same nodes, now holding the errors.
    const after = Array.from(container.querySelectorAll('[aria-live="polite"]'));
    expect(after).toEqual(regions);
    expect(after.map((r) => r.textContent)).toEqual(['Required', 'Accept them']);
  });

  it('valid field: no aria-invalid, describedby only the hint, none at all without hint', () => {
    const { rerender } = render(
      <Field label="Name" hint="Full name">
        <Input />
      </Field>,
    );
    let input = screen.getByLabelText('Name');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Full name');
    rerender(
      <Field label="Name" error="">
        <Input />
      </Field>,
    );
    input = screen.getByLabelText('Name');
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });

  it('required and disabled flow to the control; the asterisk is hidden from AT', () => {
    render(
      <Field label="Code" required disabled htmlFor="code">
        <Input />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Code' }) as HTMLInputElement;
    expect(input.id).toBe('code');
    expect(input.required).toBe(true);
    expect(input.disabled).toBe(true);
    expect(document.querySelector('.sb-field__required')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('own aria-describedby is joined, own props win over the Field', () => {
    render(
      <>
        <p id="extra">extra</p>
        <Field label="Pin" hint="4 digits">
          <Input aria-describedby="extra" id="pin" required={false} />
        </Field>
      </>,
    );
    // The Field's id wins over the control's so the label always points at it.
    const input = screen.getByLabelText('Pin') as HTMLInputElement;
    expect(input.id).not.toBe('pin');
    expect(input.getAttribute('aria-describedby')?.split(' ')).toContain('extra');
    expect(input.getAttribute('aria-describedby')?.split(' ')).toHaveLength(2);
    expect(input.required).toBe(false);
  });

  it('hideLabel keeps the accessible name', () => {
    render(
      <Field label="Search" hideLabel>
        <Input type="search" />
      </Field>,
    );
    expect(screen.getByRole('searchbox', { name: 'Search' })).toBeTruthy();
    expect(document.querySelector('label')?.className).toContain('sb-sr-only');
  });

  it('standalone Input: invalid prop, aria-invalid prop, forwards ref and events', () => {
    const ref = createRef<HTMLInputElement>();
    const onChange = vi.fn();
    render(
      <>
        <Input ref={ref} aria-label="a" invalid onChange={onChange} size="sm" />
        <Input aria-label="b" aria-invalid="true" />
      </>,
    );
    const a = screen.getByRole('textbox', { name: 'a' });
    expect(ref.current).toBe(a);
    expect(a.getAttribute('aria-invalid')).toBe('true');
    expect(a.className).toContain('sb-control--sm');
    expect(screen.getByRole('textbox', { name: 'b' }).getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(a, { target: { value: 'x' } });
    expect(onChange).toHaveBeenCalled();
  });
});

describe('Textarea', () => {
  it('works inside a Field and forwards the ref', () => {
    const ref = createRef<HTMLTextAreaElement>();
    render(
      <Field label="Bio" error="Too long">
        <Textarea ref={ref} />
      </Field>,
    );
    const ta = screen.getByLabelText('Bio');
    expect(ta.tagName).toBe('TEXTAREA');
    expect(ref.current).toBe(ta);
    expect(ta.getAttribute('rows')).toBe('4');
    expect(ta.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('Select', () => {
  it('renders options from data and children, with a placeholder', () => {
    const ref = createRef<HTMLSelectElement>();
    render(
      <Field label="Plan" required>
        <Select
          ref={ref}
          placeholder="Choose…"
          defaultValue=""
          options={[
            { value: 'free', label: 'Free' },
            { value: 'pro', label: 'Pro', disabled: true },
          ]}
        >
          <option value="team">Team</option>
        </Select>
      </Field>,
    );
    const select = screen.getByRole('combobox', { name: 'Plan' }) as HTMLSelectElement;
    expect(ref.current).toBe(select);
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', 'free', 'pro', 'team']);
    expect(select.options[0]?.disabled).toBe(true); // placeholder not re-selectable when required
    expect(select.options[2]?.disabled).toBe(true);
    fireEvent.change(select, { target: { value: 'team' } });
    expect(select.value).toBe('team');
  });

  it('optional select keeps the placeholder selectable; invalid standalone', () => {
    render(<Select aria-label="Tone" placeholder="Any" invalid options={[{ value: 'a', label: 'A' }]} />);
    const select = screen.getByRole('combobox', { name: 'Tone' }) as HTMLSelectElement;
    expect(select.options[0]?.disabled).toBe(false);
    expect(select.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('Checkbox', () => {
  it('has its own clickable label, hint and error wired', () => {
    const onChange = vi.fn();
    render(<Checkbox label="Accept terms" hint="Required to continue" error="You must accept" onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'Accept terms' }) as HTMLInputElement;
    expect(box.getAttribute('aria-invalid')).toBe('true');
    const ids = (box.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual(['Required to continue', 'You must accept']);
    fireEvent.click(screen.getByText('Accept terms'));
    expect(box.checked).toBe(true);
    expect(onChange).toHaveBeenCalled();
  });

  it('indeterminate, forwarded ref, own id and describedby', () => {
    const ref = createRef<HTMLInputElement>();
    const { rerender } = render(<Checkbox ref={ref} id="all" label="All" indeterminate aria-describedby="x" />);
    const box = screen.getByRole('checkbox', { name: 'All' }) as HTMLInputElement;
    expect(ref.current).toBe(box);
    expect(box.id).toBe('all');
    expect(box.indeterminate).toBe(true);
    expect(box.getAttribute('aria-describedby')).toBe('x');
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    rerender(<Checkbox ref={ref} id="all" label="All" />);
    expect(box.indeterminate).toBe(false);
    expect(box.hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('joinIds', () => {
  it('skips empty parts and returns undefined when nothing is left', () => {
    expect(joinIds('a', false, undefined, '', 'b')).toBe('a b');
    expect(joinIds(null, false)).toBeUndefined();
  });
});

describe('label / error shorthand (the generator props)', () => {
  it('Input with label and error builds its own Field', () => {
    const onChange = vi.fn();
    render(<Input label="Email" name="email" type="email" value="" onChange={onChange} error="Required" required minLength={3} />);
    const input = screen.getByRole('textbox', { name: 'Email' }) as HTMLInputElement;
    expect(input.name).toBe('email');
    expect(input.required).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Required');
    fireEvent.change(input, { target: { value: 'a@b.c' } });
    expect(onChange).toHaveBeenCalled();
  });

  it('error undefined = valid; own id becomes the label target; ref forwarded', () => {
    const ref = createRef<HTMLInputElement>();
    render(<Input ref={ref} label="Search" id="q" name="q" type="search" value="" onChange={() => {}} error={undefined} hint="Name or email" />);
    const input = screen.getByRole('searchbox', { name: 'Search' });
    expect(input.id).toBe('q');
    expect(ref.current).toBe(input);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });

  it('inside a Field the shorthand label is ignored (no nested Field)', () => {
    render(
      <Field label="Outer">
        <Input label="Inner" />
      </Field>,
    );
    expect(screen.getByRole('textbox', { name: 'Outer' })).toBeTruthy();
    expect(document.querySelectorAll('.sb-field')).toHaveLength(1);
  });

  it('Textarea and Select take the shorthand too', () => {
    render(
      <>
        <Textarea label="Notes" error="Too long" disabled />
        <Select label="Plan" options={[{ value: 'a', label: 'A' }]} />
      </>,
    );
    const ta = screen.getByRole('textbox', { name: 'Notes' }) as HTMLTextAreaElement;
    expect(ta.disabled).toBe(true);
    expect(ta.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('combobox', { name: 'Plan' })).toBeTruthy();
  });
});

describe('Select is named by its label, not its placeholder (P24-131)', () => {
  const options = [{ value: 'a', label: 'Active' }];
  it('the label names it, the placeholder is only the empty option', () => {
    render(<Select label="Status" placeholder="Pick one" options={options} />);
    const select = screen.getByRole('combobox', { name: 'Status' });
    expect(select.hasAttribute('aria-label')).toBe(false);
  });
  it('hideLabel keeps the label for screen readers (Input, Textarea and Select)', () => {
    render(
      <>
        <Select label="Status" hideLabel placeholder="Pick one" options={options} />
        <Input label="Search" hideLabel />
        <Textarea label="Notes" hideLabel />
      </>,
    );
    expect(screen.getByRole('combobox', { name: 'Status' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Search' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Notes' })).toBeTruthy();
    expect(Array.from(document.querySelectorAll('.sb-field__label')).every((l) => l.classList.contains('sb-sr-only'))).toBe(true);
  });
  it('with no name at all, the placeholder names it; an own aria-label or a Field wins', () => {
    render(
      <>
        <Select placeholder="Status" options={options} />
        <Select placeholder="Pick one" aria-label="Country" options={options} />
        <Field label="City">
          <Select placeholder="Pick one" options={options} />
        </Field>
      </>,
    );
    expect(screen.getByRole('combobox', { name: 'Status' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Country' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'City' }).hasAttribute('aria-label')).toBe(false);
  });
});
