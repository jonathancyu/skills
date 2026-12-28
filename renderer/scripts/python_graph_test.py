"""Isolated regressions for the Python architecture extractor."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).with_name('python_graph.py')
SPEC = importlib.util.spec_from_file_location('python_graph', SCRIPT)
python_graph = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = python_graph
SPEC.loader.exec_module(python_graph)


class ExtractTest(unittest.TestCase):
    def test_symbol_calls_collaborators_imports_and_visibility(self):
        sources = {
            'backend/example/store.py': '''
class Storage:
    def read(self) -> int: return 7
    def unused(self) -> None: pass
''',
            'backend/example/model.py': 'class Draft: pass\n',
            'backend/example/test_store.py': 'class TestOnly:\n    def test_read(self): pass\n',
            'backend/example/test_operations.py': 'class RunCoordinator: pass\n',
            'backend/example/tests_overview.py': 'class ReportSummary: pass\n',
            'backend/example/fixtures/example.py': 'class FixtureOnly: pass\n',
            'backend/example/service.py': '''
from typing import TYPE_CHECKING
from .store import Storage as Store

if TYPE_CHECKING:
    from .model import Draft

class Service:
    def __init__(self, repository: Store):
        self._repository, self.hits = repository, 0

    @property
    def ready(self): return bool(self.hits)

    def execute(self, item: 'Draft'):
        self._refresh()
        return self._repository.read()

    def shadowed(self, Store):
        return Store()

    def _refresh(self): self.hits += 1

raise RuntimeError('SOURCE_LITERAL_SENTINEL')
''',
            'plugins/task.py': '''
from example.service import Service
def run(service: Service): return service.execute(None)
''',
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, body in sources.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(body, encoding='utf-8')
            graph, skipped = python_graph.extract(root, ['plugins', 'backend/example'])
            repeated, _ = python_graph.extract(root, ['backend/example', 'plugins'])
        self.assertEqual(graph, repeated)
        self.assertEqual(skipped, [])
        self.assertNotIn('SOURCE_LITERAL_SENTINEL', json.dumps(graph))
        self.assertNotIn(directory, json.dumps(graph))
        nodes = {node['id']: node for node in graph['nodes']}
        self.assertEqual({n['id'] for n in nodes.values() if n['parent'] == '.'}, {'backend', 'plugins'})
        self.assertEqual(nodes['backend']['kind'], 'package')
        self.assertFalse({'TestOnly', 'FixtureOnly'} & {n['name'] for n in nodes.values()})
        self.assertIn('backend/example/test_operations.py#RunCoordinator', nodes)
        self.assertIn('backend/example/tests_overview.py#ReportSummary', nodes)
        self.assertEqual(len(nodes), len(graph['nodes']))
        self.assertTrue(all(n['parent'] in nodes or n['parent'] is None for n in nodes.values()))
        links = {(l['from'], l['to'], l['kind']) for l in graph['links']}
        self.assertTrue(all(a in nodes and b in nodes for a, b, _ in links))

        file = 'backend/example/service.py'
        service = file + '#Service'
        store_file = 'backend/example/store.py'
        store = store_file + '#Storage'
        model = 'backend/example/model.py#Draft'
        self.assertEqual(nodes[service + '.ready']['kind'], 'accessor')
        self.assertEqual(nodes[service + '._repository']['access'], 'private')
        self.assertEqual(nodes[service + '.hits']['kind'], 'field')
        self.assertEqual(nodes[service + '._refresh']['access'], 'private')
        self.assertIn(store + '.unused', nodes)
        self.assertIn((file, store_file, 'import'), links)
        self.assertIn((file, model.split('#')[0], 'type'), links)
        self.assertIn((service + '.execute', model, 'type'), links)
        self.assertIn((service + '.execute', service + '._refresh', 'call'), links)
        self.assertIn((service + '.execute', store + '.read', 'call'), links)
        self.assertIn(('plugins/task.py#run', service + '.execute', 'call'), links)
        self.assertNotIn((service + '.shadowed', store, 'new'), links)

    def test_isolated_cli_accepts_single_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'module.py').write_text('async def task(): pass\n')
            output = root / 'result.json'
            subprocess.run([
                sys.executable, '-I', '-B', str(SCRIPT), '--root', str(root),
                '--source', 'module.py', '--out', str(output),
            ], check=True, capture_output=True)
            graph = json.loads(output.read_text())
            self.assertEqual(graph['typescript'], 'python')
            self.assertEqual([n['id'] for n in graph['nodes']], ['.', 'module.py', 'module.py#task'])


if __name__ == '__main__':
    unittest.main()
