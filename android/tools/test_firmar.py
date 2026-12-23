"""Tests for firmar.sh: one run in a terminal gives the owner a key and a signed app, or leaves nothing behind.

Run: python3 -I android/tools/test_firmar.py
The real key is never touched: every run has its own temporary home, key, output and project, and a fake gradle.
"""
import datetime
import hashlib
import os
import pty
import re
import select
import shutil
import signal
import subprocess
import tempfile
import termios
import time
import unittest
import zipfile
from pathlib import Path

ANDROID = Path(__file__).resolve().parent.parent
HOME = Path.home()
UNSIGNED = 'app/build/outputs/apk/release/app-release-unsigned.apk'
NEW = ' %s\\"$1 '  # the shortest allowed, with everything a careless script would mangle

OLD = 'vieja-Zx9 7Qw'  # opens the key below
# a shell that tells everything: it prints each command and exports each variable, the script's own included
TELLTALE = {'SHELLOPTS': 'xtrace:allexport', 'CLAVE': 'x', 'OTRA': 'x'}
LIKE_JAVA = 'trap "exit 130" INT\n'  # on Ctrl+C it ends by itself, with a code: bash does not see that a signal did it
FOREVER = 'for ((;;)); do sleep .1; done'
HALF_KEY = 'while [ "$1" != -keystore ]; do shift; done; echo half > "$2"; '
ANY_PASSWORD = 'exit 0'  # a keytool for the tests about what comes later: the real one takes its time
LIGHT = '-XX:TieredStopAtLevel=1 -XX:+UseSerialGC'  # Java starts in half the time, but would take ages to make a 4096-bit key

unsigned = None
old_key = None


def setUpModule():
    global unsigned, old_key
    tmp = tempfile.TemporaryDirectory(prefix='h19-')
    unittest.addModuleCleanup(tmp.cleanup)
    unsigned = ANDROID / UNSIGNED
    if not unsigned.is_file():
        unsigned = bare_apk(Path(tmp.name))
    old_key = Path(tmp.name) / 'old.jks'
    said = sdk('keytool', '-genkeypair', '-keystore', old_key, '-storetype', 'PKCS12', '-alias', 'hoyo19', '-keyalg', 'RSA',
               '-keysize', '2048', '-dname', 'CN=old', '-storepass:file', '/dev/stdin', typed=OLD)
    assert old_key.is_file(), said


def sdk(*cmd, typed=''):
    """Runs an SDK tool directly, to check the script's work without trusting the script."""
    return subprocess.run(['bash', '-c', '. "$0" && exec "$@"', HOME / 'Android' / 'env.sh', *cmd], input=typed + '\n',
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env={**os.environ, 'JAVA_TOOL_OPTIONS': LIGHT}).stdout


def bare_apk(folder):
    """The smallest app there is, for a computer where the game was never built."""
    (folder / 'AndroidManifest.xml').write_text(
        '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="hoyo19.bare">'
        '<uses-sdk android:minSdkVersion="24" android:targetSdkVersion="36"/><application android:hasCode="false"/></manifest>')
    said = sdk('aapt2', 'link', '-o', folder / 'bare.apk', '--manifest', folder / 'AndroidManifest.xml',
               '-I', HOME / 'Android' / 'Sdk' / 'platforms' / 'android-36' / 'android.jar')
    assert (folder / 'bare.apk').is_file(), said
    return folder / 'bare.apk'


def key_info(key, password):
    return sdk('keytool', '-J-Duser.language=en', '-J-Duser.timezone=UTC', '-list', '-v', '-keystore', key,
               '-storepass:file', '/dev/stdin', typed=password)


def fingerprint(info):
    m = re.search(r'SHA256: ([0-9A-F:]{95})', info)
    return m and m[1]


def signer(apk):
    """The fingerprint of the certificate an APK is signed with, or what is wrong with its signature."""
    said = sdk('apksigner', 'verify', '--print-certs', apk)
    m = re.search(r'^Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})$', said, re.M)
    return ':'.join(re.findall('..', m[1].upper())) if m else said


class Run:
    """firmar.sh in a terminal and a folder of its own, with someone looking over its shoulder."""

    def __init__(self, key=None, gradle='cp "{unsigned}" "$2/{UNSIGNED}"'):
        self.tmp = tempfile.TemporaryDirectory(prefix='h19-')
        self.box = box = Path(self.tmp.name)
        self.key, self.apks, self.built = box / 'firma' / 'hoyo19.jks', box / 'apk', box / 'built'
        # the project, with another version and what the last build left there
        (box / 'android' / UNSIGNED).parent.mkdir(parents=True)
        shutil.copy(unsigned, box / 'android' / UNSIGNED)
        shutil.copy(ANDROID / 'firmar.sh', box / 'android')
        conf = (ANDROID / 'app' / 'build.gradle').read_text(encoding='utf8')
        (box / 'android' / 'app' / 'build.gradle').write_text(re.sub(r"versionName = '[^']*'", "versionName = '7.3'", conf), encoding='utf8')
        if key:
            self.key.parent.mkdir(mode=0o700)
            shutil.copy(key, self.key)
        # the real tools, behind a gradle that takes no time
        for d in ('bin', 'tmp', 'home/Android'):
            (box / d).mkdir(parents=True)
        self.fake('gradle', LIKE_JAVA + f'[ "$1 $3" = "-p assembleRelease" ] || exit 64\n{{ printf "%s\\0" "$@"; env -0; }} > "{self.built}"\n'
                  + gradle.format(unsigned=unsigned, UNSIGNED=UNSIGNED))
        conf = (HOME / 'Android' / 'env.sh').read_text(encoding='utf8')
        (box / 'home/Android/env.sh').write_text(conf.replace('$HOME', str(HOME)) + f'\nexport PATH="{box}/bin:$PATH"\n', encoding='utf8')
        self.raw, self.mark, self.typed, self.seen, self.pid, self.code = b'', 0, [], set(), None, None

    def go(self, java=LIGHT, **env):
        self.before, box = self.files(), self.box
        if java:
            env['JAVA_TOOL_OPTIONS'] = java
        self.pid, self.fd = pty.fork()
        if not self.pid:
            try:
                os.chdir(box)
                os.umask(0o022)
                signal.signal(signal.SIGPIPE, signal.SIG_DFL)
                os.execvpe('bash', ['bash', 'android/firmar.sh'], {
                    'HOME': str(box / 'home'), 'PATH': os.environ['PATH'], 'LANG': os.environ.get('LANG', 'C.UTF-8'), 'TERM': 'xterm',
                    'TMPDIR': str(box / 'tmp'), 'H19_KS': str(self.key), 'H19_OUT': str(self.apks), **env})
            finally:
                os._exit(127)
        self.tty = os.open(os.ptsname(self.fd), os.O_RDWR | os.O_NOCTTY)  # the terminal outlives the script, as the owner's does
        return self

    def fake(self, name, body):
        f = self.box / 'bin' / name
        f.write_text('#!/usr/bin/env bash\n' + body + '\n', encoding='utf8')
        f.chmod(0o755)

    @property
    def text(self):
        return self.raw.decode('utf8', 'replace').replace('\r\n', '\n')

    @property
    def reply(self):
        """What it said after the last answer."""
        return self.raw[self.mark:].decode('utf8', 'replace').replace('\r\n', '\n')

    def look(self):
        """Keeps all that others could see meanwhile: the screen, every process's arguments and environment, the files."""
        if select.select([self.fd], [], [], .005)[0]:
            self.raw += os.read(self.fd, 65536)
        todo, files = [self.pid], []
        while todo:
            proc = Path(f'/proc/{todo.pop()}')
            files += [proc / 'cmdline', proc / 'environ']
            try:
                todo += (proc / 'task' / proc.name / 'children').read_text().split()
            except OSError:
                pass
        for d in (self.key.parent, self.apks, self.box / 'tmp'):
            files += [f for f in d.rglob('*') if f.suffix != '.apk']
        for f in files:
            try:
                self.seen.add(f.read_bytes())
            except OSError:
                pass

    def over(self):
        if self.code is None:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                self.code = os.waitstatus_to_exitcode(status)
                while select.select([self.fd], [], [], .02)[0]:
                    self.raw += os.read(self.fd, 65536)
        return self.code is not None

    def asking(self):
        """A question on the screen since the last answer, what is typed does not show, and the script sleeps until it comes."""
        # not before it sleeps: a Ctrl+C between the question and the read is lost, and nobody is that quick
        return (self.raw[self.mark:].endswith(b': ') and not termios.tcgetattr(self.tty)[3] & termios.ECHO
                and Path(f'/proc/{self.pid}/stat').read_text().rsplit(')', 1)[1].split()[0] == 'S')

    def until(self, done):
        """Waits for something to happen: False if the script ends before."""
        end = time.monotonic() + 60
        while not self.over() and not done():
            if time.monotonic() > end:
                raise AssertionError('Stuck:\n' + self.text)
            self.look()
        return self.code is None

    def asks(self):
        return self.until(self.asking)

    def press(self, keys):
        self.mark = len(self.raw)
        os.write(self.fd, keys)

    def answer(self, *passwords):
        for p in passwords:
            if self.asks():
                self.typed.append(p)
                self.press(p.encode() + b'\n')
        return self

    def end(self):
        """The exit code, or None if it still asks for something."""
        self.asks()
        return self.code

    def files(self):
        """All there is in the folders of the key, the APK and the temporary files."""
        return {str(p.relative_to(self.box)): (oct(p.stat().st_mode), p.is_file() and hashlib.sha256(p.read_bytes()).hexdigest())
                for d in (self.key.parent, self.apks, self.box / 'tmp') if d.exists() for p in (d, *d.rglob('*'))}

    def close(self):
        if self.pid:
            if not self.over():
                os.killpg(self.pid, signal.SIGKILL)
                os.waitpid(self.pid, 0)
            os.close(self.tty)
            os.close(self.fd)
        self.tmp.cleanup()

    def leaks(self):
        """Where a password could be read: on the screen, or in what was seen of the processes and the files."""
        seen = [self.raw, *self.seen] + ([self.built.read_bytes()] if self.built.exists() else [])
        return [s for s in seen for p in self.typed if p.encode() in s]

    def caught(self, *tools):
        """Whether each of these commands was seen running: a watch that sees nothing proves nothing."""
        return [any(t.encode().replace(b' ', b'\0') in s for s in self.seen) for t in tools]


def start(test, **k):
    r = Run(**k)
    test.addCleanup(r.close)
    return r.go()


class FirstTime(unittest.TestCase):
    """No key yet: one run makes it, signs the game with it and says what to do next."""

    @classmethod
    def setUpClass(cls):
        cls.r = Run()
        cls.addClassCleanup(cls.r.close)
        cls.code = cls.r.go(java=None).answer(NEW, NEW).end()
        cls.info = key_info(cls.r.key, NEW)

    def test_asks_only_for_the_new_password_twice(self):
        self.assertEqual((self.code, self.r.typed), (0, [NEW, NEW]), self.r.text)

    def test_key_is_good_for_every_version_to_come(self):
        for part in ('Keystore type: PKCS12', 'contains 1 entry', 'Alias name: hoyo19', 'Entry type: PrivateKeyEntry', '4096-bit RSA key'):
            self.assertIn(part, self.info)
        days = [datetime.datetime.strptime(d, '%a %b %d %H:%M:%S UTC %Y')
                for d in re.search(r'Valid from: (.*) until: (.*)', self.info).groups()]
        self.assertEqual((days[1] - days[0]).days, 10000)

    def test_certificate_names_the_developer_and_not_the_game(self):
        """It is public and for ever, and the game may have to change its name."""
        self.assertEqual(re.findall(r'^(?:Owner|Issuer): (.*)$', self.info, re.M), ['CN=Yesid-cib', 'CN=Yesid-cib'], self.info)

    def test_only_the_owner_can_read_the_key(self):
        self.assertTrue(self.r.key.is_file())
        self.assertEqual([oct(p.stat().st_mode & 0o777) for p in (self.r.key.parent, self.r.key)], ['0o700', '0o600'])

    def test_apk_is_signed_with_that_key_under_both_names(self):
        self.assertEqual(sorted(p.name for p in self.r.apks.glob('*')), ['19Banderas-7.3.apk', '19Banderas.apk'])
        a, b = (self.r.apks / n for n in ('19Banderas-7.3.apk', '19Banderas.apk'))
        self.assertEqual(signer(a), fingerprint(self.info))
        self.assertEqual(hashlib.sha256(a.read_bytes()).digest(), hashlib.sha256(b.read_bytes()).digest())

    def test_password_is_never_in_sight(self):
        self.assertEqual(self.r.caught('keytool -genkeypair', 'apksigner sign'), [True, True])
        self.assertEqual(self.r.leaks(), [])

    def test_no_working_files_left(self):
        self.assertEqual([p.name for d in (self.r.key.parent, self.r.box / 'tmp') for p in d.glob('*')], ['hoyo19.jks'])

    def test_says_where_the_apk_is_and_its_fingerprint(self):
        end = self.r.text[-1500:]
        for part in (str(self.r.apks / '19Banderas-7.3.apk'), str(self.r.apks / '19Banderas.apk'), fingerprint(self.info) or 'a fingerprint'):
            self.assertIn(part, end)

    def test_says_to_copy_the_key_elsewhere(self):
        end = self.r.text[-1000:]
        for part in (str(self.r.key), 'USB', 'gestor de contraseñas'):
            self.assertIn(part, end)


class FirstTimeButTheBuildFails(unittest.TestCase):
    """By then the key is made: it stays, and the owner is told to look after it. All in a telltale shell."""

    @classmethod
    def setUpClass(cls):
        cls.r = r = Run(gradle='exit 1')
        cls.addClassCleanup(r.close)
        r.key.parent.mkdir(mode=0o755)
        r.fake('keytool', 'exec "$JAVA_HOME/bin/keytool" "${@/#4096/2048}"')  # a smaller key, just to save time
        cls.code = r.go(**TELLTALE).answer('Abc-1234', 'Abc-1235', 'Zx9 fuga-7Qw', 'Zx9 fuga-7Qw').end()

    def test_key_stays_for_the_next_time(self):
        self.assertEqual((self.code, self.r.built.exists(), self.r.apks.exists()), (1, True, False), self.r.text)
        self.assertIn('Entry type: PrivateKeyEntry', key_info(self.r.key, 'Zx9 fuga-7Qw'))

    def test_owner_is_told_to_copy_it(self):
        for part in (str(self.r.key), 'USB', 'gestor de contraseñas'):
            self.assertIn(part, self.r.reply)

    def test_folder_that_was_there_is_closed_to_others(self):
        self.assertEqual(oct(self.r.key.parent.stat().st_mode & 0o777), '0o700')

    def test_password_is_never_in_sight(self):
        self.assertEqual(self.r.caught('keytool -genkeypair'), [True])
        self.assertEqual(self.r.leaks(), [])


class KeyMovedAway(unittest.TestCase):
    """A key made twice is a game nobody can update: if there is a signed APK, the key existed and is somewhere else. The first one was called Hoyo19."""

    def test_warns_before_making_another(self):
        for signed in ('19Banderas.apk', 'Hoyo19.apk', None):
            with self.subTest(signed=signed):
                r = Run()
                self.addCleanup(r.close)
                if signed:
                    r.apks.mkdir()
                    (r.apks / signed).write_bytes(b'the last version')
                self.assertTrue(r.go().asks(), r.text)
                self.assertEqual([part in r.text for part in ('Ctrl+C', str(r.key), str(r.apks / (signed or '.apk')))], [bool(signed)] * 3, r.text)


class NewPassword(unittest.TestCase):
    """One that could lock the owner out later is explained and asked for again, three times at most."""

    def test_says_what_is_wrong_and_asks_again(self):
        for typed, why in ((['Abc-123'], '8 caracteres'), (['contraseña-larga'], 'ñ'), (['una\ttabulada'], 'ñ'),
                           (['Abc-1234', 'Abc-1235'], 'no coinciden')):
            with self.subTest(typed=typed):
                r = start(self)
                self.assertTrue(r.answer(*typed).asks(), r.text)
                self.assertIn(why, r.reply)

    def test_three_bad_ones_and_it_stops_with_nothing_done(self):
        r = start(self)
        bad = ['Abc-123', 'contraseña-larga', 'Abc-1234', 'Abc-1235']
        self.assertEqual((r.answer(*bad).end(), r.typed), (1, bad), r.text)
        self.assertEqual((r.key.parent.exists(), r.built.exists()), (False, False))


class SecondTime(unittest.TestCase):
    """The key is there: only its password is asked for, and it signs with that key. In a telltale shell again."""

    @classmethod
    def setUpClass(cls):
        cls.r = r = Run(key=old_key)
        cls.addClassCleanup(r.close)
        r.apks.mkdir()
        (r.apks / '19Banderas.apk').write_bytes(b'the last version')
        cls.code = r.go(**TELLTALE).answer('no es esta', OLD).end()

    def test_a_slip_is_forgiven_and_nothing_else_is_asked(self):
        self.assertEqual((self.code, self.r.typed), (0, ['no es esta', OLD]), self.r.text)
        self.assertNotIn('USB', self.r.text)

    def test_key_is_left_alone(self):
        self.assertEqual({k: v for k, v in self.r.files().items() if 'firma' in k}, {k: v for k, v in self.r.before.items() if 'firma' in k})

    def test_new_version_takes_the_place_of_the_last_one(self):
        self.assertEqual(sorted(p.name for p in self.r.apks.glob('*')), ['19Banderas-7.3.apk', '19Banderas.apk'])
        self.assertEqual(signer(self.r.apks / '19Banderas.apk'), fingerprint(key_info(old_key, OLD)))

    def test_password_is_never_in_sight(self):
        self.assertEqual(self.r.caught('keytool -list', 'apksigner sign'), [True, True])
        self.assertEqual(self.r.leaks(), [])


class NotTheKey(unittest.TestCase):
    """Without the right password for the right file, it says so before building and touches nothing."""

    def test_wrong_password_is_told_before_building(self):
        r = start(self, key=old_key)
        for left in (2, 1, 0):
            r.answer('no es esta')
            self.assertEqual(r.asks(), left > 0, r.text)
            self.assertIn('incorrecta', r.reply)
        self.assertEqual((r.code, r.built.exists(), r.apks.exists()), (1, False, False), r.text)
        self.assertEqual(r.key.read_bytes(), old_key.read_bytes())

    def test_file_that_is_not_a_key_is_not_called_a_wrong_password(self):
        r = start(self, key=__file__)
        self.assertEqual((r.answer(OLD).end(), r.typed, r.built.exists()), (1, [OLD], False), r.text)
        self.assertNotIn('incorrecta', r.reply)
        self.assertIn(str(r.key), r.reply)
        self.assertEqual(r.files(), r.before)

    def test_nobody_to_type_the_password(self):
        r = start(self, key=old_key)
        self.assertTrue(r.asks())
        r.press(b'\x04')  # end of input: Ctrl+D, or not run from a terminal
        self.assertEqual((r.end(), r.built.exists()), (1, False), r.text)
        self.assertIn('terminal', r.reply)


class SomethingBreaks(unittest.TestCase):
    """The folders stay as they were: no half-made key, no unsigned APK under a final name, and the last good one still there."""

    def assertNothingDone(self, r, *typed, says):
        self.addCleanup(r.close)
        r.apks.mkdir()
        (r.apks / '19Banderas.apk').write_bytes(b'the last good one')
        self.assertEqual(r.go().answer(*typed).end(), 1, r.text)
        self.assertEqual(r.files(), r.before)
        self.assertIn(says, r.reply)

    def test_build(self):
        r = Run(key=old_key, gradle='exit 1')
        r.fake('keytool', ANY_PASSWORD)
        self.assertNothingDone(r, OLD, says='podido compilar')
        self.assertTrue(r.built.exists())

    def test_signature(self):
        r = Run(key=old_key, gradle='cp not-an-app.zip "$2/{UNSIGNED}"')
        r.fake('keytool', ANY_PASSWORD)
        with zipfile.ZipFile(r.box / 'not-an-app.zip', 'w') as z:
            z.writestr('a.txt', 'a')
        self.assertNothingDone(r, OLD, says='podido firmar')
        self.assertTrue(r.built.exists())

    def test_making_the_key(self):
        r = Run()
        r.fake('keytool', HALF_KEY + 'exit 1')
        self.assertNothingDone(r, 'Abc-1234', 'Abc-1234', says='podido crear la clave')
        self.assertFalse(r.built.exists())

    def test_no_place_for_the_key(self):
        r = Run()
        r.key.parent.write_text('a file, not a folder')
        self.assertNothingDone(r, 'Abc-1234', 'Abc-1234', says='podido crear la clave')

    def test_no_place_for_the_apk(self):
        r = Run(key=old_key)
        self.addCleanup(r.close)
        r.fake('keytool', ANY_PASSWORD)
        r.apks.write_text('a file, not a folder')
        self.assertEqual(r.go().answer(OLD).end(), 1, r.text)
        self.assertIn('podido firmar', r.reply)
        self.assertEqual(r.files(), r.before)

    def test_power_cut_while_making_the_key(self):
        r = Run()
        self.addCleanup(r.close)
        r.fake('keytool', HALF_KEY + FOREVER)
        self.assertTrue(r.go().answer('Abc-1234', 'Abc-1234').until(lambda: any(f.read_text() == 'half\n' for f in r.key.parent.rglob('*') if f.is_file())))
        os.killpg(r.pid, signal.SIGKILL)
        r.end()
        self.assertFalse(r.key.exists(), 'the next run would take it for the key')

    def test_key_that_turns_up_meanwhile_is_not_overwritten(self):
        r = Run()
        self.addCleanup(r.close)
        r.fake('keytool', 'echo another > "$H19_KS"; ' + HALF_KEY)
        self.assertEqual(r.go().answer('Abc-1234', 'Abc-1234').end(), 1, r.text)
        self.assertEqual((r.key.read_text(), r.built.exists()), ('another\n', False))


class Interrupted(unittest.TestCase):
    """Ctrl+C or a closed window: it ends there, the terminal shows again what is typed and the folders stay as they were."""

    def assertStops(self, r, keys=b'\x03'):
        r.press(keys)
        self.assertEqual(r.end(), 130, r.text)
        self.assertIn('Cancelado', r.text)
        mode = termios.tcgetattr(r.tty)[3]
        self.assertEqual([bool(mode & m) for m in (termios.ECHO, termios.ICANON, termios.ISIG)], [True] * 3)
        self.assertEqual(r.files(), r.before)

    def test_while_typing_a_password(self):
        for key, typed in ((None, []), (None, ['Abc-1234']), (old_key, [])):
            with self.subTest(key=bool(key), typed=typed):
                r = start(self, key=key)
                self.assertTrue(r.answer(*typed).asks())
                self.assertStops(r, b'a medias\x03')

    def test_while_making_the_key(self):
        r = Run()
        self.addCleanup(r.close)
        r.fake('keytool', LIKE_JAVA + HALF_KEY + f'touch "{r.box}/half"; ' + FOREVER)
        r.fake('rm', f'touch "{r.box}/cleaning"; sleep .3; exec /usr/bin/rm "$@"')
        self.assertTrue(r.go().answer('Abc-1234', 'Abc-1234').until((r.box / 'half').exists))
        r.press(b'\x03')
        self.assertTrue(r.until((r.box / 'cleaning').exists))
        self.assertStops(r)  # pressed again, impatiently, while it cleans up

    def test_window_closed_while_making_the_key(self):
        for sig in (signal.SIGHUP, signal.SIGTERM):  # or the computer shuts down
            with self.subTest(sig=sig.name):
                r = Run()
                self.addCleanup(r.close)
                r.fake('keytool', HALF_KEY + f'touch "{r.box}/half"; ' + FOREVER)
                r.fake('rm', f'touch "{r.box}/cleaning"; sleep .3; exec /usr/bin/rm "$@"')
                self.assertTrue(r.go().answer('Abc-1234', 'Abc-1234').until((r.box / 'half').exists))
                os.killpg(r.pid, sig)
                self.assertTrue(r.until((r.box / 'cleaning').exists), r.text)
                os.killpg(r.pid, sig)  # it comes more than once
                # an exit code of its own: a bash killed by the signal leaves the cleaning undone, or loops for ever, now and then
                self.assertEqual(r.end(), 128 + sig)
                self.assertEqual(r.files(), r.before)
                self.assertEqual(subprocess.run(['pgrep', '-g', str(r.pid)], capture_output=True, text=True).stdout, '')

    def test_while_building(self):
        r = Run(key=old_key, gradle=FOREVER)
        self.addCleanup(r.close)
        r.fake('keytool', ANY_PASSWORD)
        self.assertTrue(r.go().answer(OLD).until(r.built.exists))
        self.assertStops(r)


if __name__ == '__main__':
    unittest.main(verbosity=2)
