import io
import subprocess
import unittest
from unittest.mock import patch
import zipfile

import check
from snapshot import changes, deployed_revision


class ReleaseTests(unittest.TestCase):
    def test_customer_facing_changes_always_require_owner(self):
        for file in ('index.html', 'app.js', 'content.js', 'site.css', 'views/contact.jpg'):
            before = {file: b'old'}
            for new in ({}, {file: b'new'}, {**before, 'extra.js': b'script'}):
                with self.subTest(file=file):
                    self.assertTrue(changes(before, new))
        self.assertFalse(changes({'index.html': b'old'}, {'index.html': b'old'}))
        self.assertFalse(changes({}, {'icon-license.txt': b'license'}))

    def test_previous_success_survives_failed_release(self):
        rows = [{'id': i, 'ref': 'main', 'sha': str(i)*40} for i in [3, 2, 1]]
        def mock(path):
            if '?' in path:
                return rows
            return [{'state': 'failure' if '/3/' in path else 'success'}]
        self.assertEqual(deployed_revision(mock), '2'*40)
        rows[1]['ref'] = 'test'
        with self.assertRaises(ValueError):
            deployed_revision(mock)

    def test_missing_or_unresolved_backup_source_stops_release(self):
        with self.assertRaises(ValueError):
            deployed_revision(lambda path: [])
        with self.assertRaises(ValueError):
            deployed_revision(lambda path: [{'id': 42}] if '?' in path else [{'state': 'queued'}])

    def test_bad_archive_is_rejected(self):
        memory = io.BytesIO()
        with zipfile.ZipFile(memory, 'w') as archive:
            for name in ('index.html', 'site.css', 'content.js', 'app.js', '../extra.txt'):
                archive.writestr(name, 'fixture')
        with zipfile.ZipFile(memory) as archive:
            with self.assertRaises(ValueError):
                check.validate_archive(archive)

    def test_failure_of_either_audit_is_fatal(self):
        for folder in (check.BUILD, check.QA):
            def npm(*args, cwd):
                if cwd == folder and args[1] == 'audit':
                    self.assertIn('--audit-level=low', args)
                    raise subprocess.CalledProcessError(1, args)
            with patch.object(check, 'command', npm), self.assertRaises(subprocess.CalledProcessError):
                check.check_dependencies()

    def test_cannot_continue_after_command_error(self):
        with self.assertRaises(subprocess.CalledProcessError):
            check.command(check.sys.executable, '-c', 'raise SystemExit(1)')


if __name__ == '__main__':
    unittest.main()
