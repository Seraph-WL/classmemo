import type { Entity, StudentData } from './domain';

// Only the names actually used in a request can be restored. Name and alias
// codes are separate so a shared alias can never imply a specific student.
export class StudentNameMask {
  private readonly names = new Map<string, string[]>();
  private readonly codes = new Map<string, string>();
  private readonly issued = new Map<string, string>();
  private readonly prefix: string;

  constructor(students: Pick<StudentData, 'name' | 'aliases'>[], nonce: string, readonly enabled = true) {
    this.prefix = '【CM' + nonce.slice(0, 8) + '-';
    if (!enabled) return;
    for (const student of students) {
      for (const item of [student.name, ...(Array.isArray(student.aliases) ? student.aliases : [])]) {
        const name = typeof item === 'string' ? item.trim() : '';
        if (!name) continue;
        const choices = this.names.get(name[0]) || [];
        choices.push(name);
        this.names.set(name[0], choices);
      }
    }
    for (const choices of this.names.values()) choices.sort((a,b) => b.length - a.length);
  }

  protect(input: string): string {
    if (!this.names.size) return input;
    let output = '';
    for (let i = 0; i < input.length;) {
      const name = this.names.get(input[i])?.find(s => input.startsWith(s, i));
      if (!name) {
        output += input[i++];
        continue;
      }
      let code = this.codes.get(name);
      if (!code) {
        code = this.prefix + (this.issued.size + 1) + '】';
        this.codes.set(name, code);
        this.issued.set(code, name);
      }
      output += code;
      i += name.length;
    }
    return output;
  }

  restore(input: string): string {
    return input.replace(/【CM[^【】]*】/g, code => this.issued.get(code) ?? code);
  }

  canLink(candidate: string, protectedSource: string): boolean {
    return !!candidate && (!this.enabled || this.issued.has(candidate)) && protectedSource.includes(candidate);
  }

  // Walk data values before serialization. Never transform JSON syntax, image
  // bytes or transport fields. Do not send duplicate workbench data or IDs.
  transform(data: unknown, restore = false): any {
    if (!this.enabled) return data;
    if (typeof data === 'string') return restore ? this.restore(data) : this.protect(data);
    if (Array.isArray(data)) return data.map(item => this.transform(item, restore));
    if (data && typeof data === 'object') {
      return Object.fromEntries(Object.entries(data)
        .filter(([key]) => !['upstream', 'studentId', 'studentIds'].includes(key))
        .map(([key, value]) => [key, this.transform(value, restore)]));
    }
    return data;
  }
}

export const maskStudents = (students: Entity[], nonce: string, enabled: boolean) =>
  new StudentNameMask(students.map(s => ({ name: String(s.data.name), aliases: s.data.aliases as string[] })), nonce, enabled);
