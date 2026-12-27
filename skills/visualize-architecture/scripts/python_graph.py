"""Extract a graph of Python declarations and statically resolved references."""
import argparse
import ast
from collections import defaultdict
from dataclasses import dataclass, field
import json
import os
from pathlib import Path
import platform
import re
import sys
import tokenize
import warnings


EXCLUDED_DIRS = {
    '__pycache__', '__tests__', '__fixtures__', 'dist', 'fixtures', 'node_modules',
    'test', 'tests', 'testing',
}
TEST_FILE = re.compile(r'^(test_.*|tests?|conftest|fixtures?)\.py$|_test\.py$')
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)


def dotted(expression):
    if isinstance(expression, ast.Name):
        return expression.id
    if isinstance(expression, ast.Attribute) and (prefix := dotted(expression.value)):
        return prefix + '.' + expression.attr
    return None


def annotation_name(expression):
    name = dotted(expression)
    if name:
        return name
    if isinstance(expression, ast.Constant) and isinstance(expression.value, str):
        try:
            return annotation_name(ast.parse(expression.value, mode='eval').body)
        except (SyntaxError, RecursionError):
            return None
    if isinstance(expression, ast.Subscript) and dotted(expression.value) in {'Optional', 'typing.Optional'}:
        return annotation_name(expression.slice)
    if isinstance(expression, ast.BinOp) and isinstance(expression.op, ast.BitOr):
        if isinstance(expression.right, ast.Constant) and expression.right.value is None:
            return annotation_name(expression.left)
        if isinstance(expression.left, ast.Constant) and expression.left.value is None:
            return annotation_name(expression.right)
    return None


def arguments(function):
    args = function.args
    return [*args.posonlyargs, *args.args, *args.kwonlyargs, *filter(None, (args.vararg, args.kwarg))]


def assignment_pairs(target, value):
    if isinstance(target, (ast.Tuple, ast.List)):
        values = value.elts if isinstance(value, (ast.Tuple, ast.List)) and len(value.elts) == len(target.elts) else []
        for i, item in enumerate(target.elts):
            yield from assignment_pairs(item, values[i] if values else None)
    else:
        yield target, value


def walk_body(statements):
    """Walk a lexical body without crossing definitions or function literals."""
    stack = list(reversed(statements))
    while stack:
        item = stack.pop()
        yield item
        if not isinstance(item, (*FUNCTIONS, ast.ClassDef, ast.Lambda)):
            stack.extend(reversed(list(ast.iter_child_nodes(item))))


@dataclass
class Module:
    id: str
    name: str
    package: str
    imports: dict = field(default_factory=dict)
    definitions: dict = field(default_factory=dict)
    fields: dict = field(default_factory=lambda: defaultdict(set))


class Graph:
    def __init__(self, root):
        self.root = root
        self.nodes = {}
        self.links = {}
        self.modules = {}
        self.names = {}
        self.collaborators = {}
        self.skipped = []
        self.node('.', root.name, 'scope', None)

    def node(self, id, name, kind, parent, access='public', line=None, static=False):
        node = dict(id=id, name=name, kind=kind, parent=parent, access=access)
        if line:
            node['line'] = line
        if static:
            node['static'] = True
        existing = self.nodes.setdefault(id, node)
        if existing['kind'] == 'field' and kind == 'accessor':
            self.nodes[id] = node

    def link(self, source, target, kind, line):
        if target and source != target and source in self.nodes and target in self.nodes:
            key = source, target, kind
            if key not in self.links or line < self.links[key]['line']:
                self.links[key] = {'from': source, 'to': target, 'kind': kind, 'line': line}

    def container(self, path, packages):
        if path == Path('.'):
            return '.'
        id = path.as_posix()
        if id not in self.nodes:
            self.node(id, path.name, 'package' if id in packages else 'directory', self.container(path.parent, packages))
        return id

    def declare(self, module, parent, name, kind, line, static=False):
        id = parent + ('#' if parent == module.id else '.') + name
        private = name.startswith('_') and not (name.startswith('__') and name.endswith('__'))
        access = ('local' if parent == module.id else 'private') if private else 'public'
        self.node(id, name, kind, parent, access, line, static)
        if parent == module.id:
            module.definitions[name] = id
        return id

    def module_symbol(self, qualified, types=False, seen=None):
        """Resolve a qualified name to a source module, symbol, or re-export."""
        if not qualified:
            return None
        seen = set() if seen is None else seen
        if qualified in seen:
            return None
        seen.add(qualified)
        parts = qualified.split('.')
        for size in range(len(parts), 0, -1):
            module = self.names.get('.'.join(parts[:size]))
            if not module:
                continue
            if size == len(parts):
                return module.id
            name = parts[size]
            target = module.definitions.get(name)
            if target:
                suffix = parts[size + 1:]
                id = '.'.join([target, *suffix])
                return id if id in self.nodes else None
            imported = module.imports.get(name)
            if imported and (types or not imported[1]):
                return self.module_symbol('.'.join([imported[0], *parts[size + 1:]]), types, seen)
            return None
        return None

    def module_name(self, module, qualified, types=False):
        if not qualified:
            return None
        root, _, remainder = qualified.partition('.')
        local = module.definitions.get(root)
        if local:
            id = local + ('.' + remainder if remainder else '')
            return id if id in self.nodes else None
        imported = module.imports.get(root)
        if imported and (types or not imported[1]):
            return self.module_symbol(imported[0] + ('.' + remainder if remainder else ''), types)
        return None

    def payload(self):
        return {
            'version': 1,
            'typescript': 'python',
            'python': platform.python_version(),
            'nodes': [self.nodes[key] for key in sorted(self.nodes)],
            'links': [self.links[key] for key in sorted(self.links)],
        }


def import_bindings(module, statement):
    if isinstance(statement, ast.Import):
        for alias in statement.names:
            yield alias.asname or alias.name.split('.')[0], alias.name if alias.asname else alias.name.split('.')[0], alias.name
    elif isinstance(statement, ast.ImportFrom):
        prefix = statement.module or ''
        if statement.level:
            parent = module.package.split('.') if module.package else []
            if len(parent) < statement.level:
                return
            prefix = '.'.join([*parent[:len(parent) - statement.level + 1], *filter(None, [prefix])])
        for alias in statement.names:
            if alias.name != '*':
                qualified = '.'.join(filter(None, (prefix, alias.name)))
                yield alias.asname or alias.name, qualified, qualified


def module_statements(tree):
    for statement in tree.body:
        yield statement, False
        if isinstance(statement, ast.If) and dotted(statement.test) in {'TYPE_CHECKING', 'typing.TYPE_CHECKING'}:
            for child in statement.body:
                if isinstance(child, (ast.Import, ast.ImportFrom)):
                    yield child, True


def method_shape(function):
    decorators = {dotted(decorator) or '' for decorator in function.decorator_list}
    static = bool(decorators & {'staticmethod', 'classmethod'})
    if function.name in {'__init__', '__new__'}:
        return 'constructor', static
    if (any(name.endswith(('.getter', '.setter', '.deleter')) for name in decorators)
            or decorators & {'property', 'cached_property', 'functools.cached_property'}):
        return 'accessor', static
    return 'method', static


def field_declarations(graph, module, function, class_id):
    parameters = arguments(function)
    positional = function.args.posonlyargs + function.args.args
    decorators = {dotted(decorator) for decorator in function.decorator_list}
    if not positional or decorators & {'staticmethod', 'classmethod'}:
        return
    receiver = positional[0].arg
    declared = {arg.arg: annotation_name(arg.annotation) for arg in parameters}
    for item in walk_body(function.body):
        if isinstance(item, ast.Assign):
            pairs = [pair for target in item.targets for pair in assignment_pairs(target, item.value)]
        elif isinstance(item, ast.AnnAssign):
            pairs = [(item.target, item.value)]
        else:
            continue
        for target, value in pairs:
            if not isinstance(target, ast.Attribute) or dotted(target.value) != receiver:
                continue
            id = graph.declare(module, class_id, target.attr, 'field', item.lineno)
            if isinstance(item, ast.AnnAssign):
                origin = annotation_name(item.annotation)
            elif function.name == '__init__' and isinstance(value, ast.Name):
                origin = declared.get(value.id)
            elif function.name == '__init__' and isinstance(value, ast.Call):
                origin = dotted(value.func)
            else:
                origin = None
            module.fields[id].add(origin)


def declare_module(graph, module, tree):
    for statement, type_only in module_statements(tree):
        for binding, qualified, _ in import_bindings(module, statement):
            module.imports[binding] = (qualified, type_only)
        if isinstance(statement, ast.ClassDef):
            id = graph.declare(module, module.id, statement.name, 'class', statement.lineno)
            for child in statement.body:
                if isinstance(child, FUNCTIONS):
                    kind, static = method_shape(child)
                    graph.declare(module, id, child.name, kind, child.lineno, static)
                    field_declarations(graph, module, child, id)
                elif isinstance(child, (ast.Assign, ast.AnnAssign)):
                    class_fields(graph, module, id, child)
        elif isinstance(statement, FUNCTIONS):
            graph.declare(module, module.id, statement.name, 'function', statement.lineno)
        elif isinstance(statement, (ast.Assign, ast.AnnAssign)):
            class_fields(graph, module, module.id, statement)
        elif isinstance(statement, ast.TypeAlias):
            graph.declare(module, module.id, statement.name.id, 'type', statement.lineno)


def class_fields(graph, module, parent, statement):
    targets = statement.targets if isinstance(statement, ast.Assign) else [statement.target]
    for target in targets:
        for item, _ in assignment_pairs(target, None):
            if not isinstance(item, ast.Name) or item.id == '__all__':
                continue
            id = graph.declare(module, parent, item.id, 'value' if parent == module.id else 'field', statement.lineno)
            if isinstance(statement, ast.AnnAssign) and parent != module.id:
                module.fields[id].add(annotation_name(statement.annotation))


def local_bindings(function):
    names = {argument.arg for argument in arguments(function)}
    for node in walk_body(function.body):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            names.add(node.id)
        elif isinstance(node, (*FUNCTIONS, ast.ClassDef)):
            names.add(node.name)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            names.update(alias.asname or alias.name.split('.')[0] for alias in node.names)
        elif isinstance(node, ast.ExceptHandler) and node.name:
            names.add(node.name)
        elif isinstance(node, (ast.MatchAs, ast.MatchStar)) and node.name:
            names.add(node.name)
        elif isinstance(node, ast.MatchMapping) and node.rest:
            names.add(node.rest)
    return names


class Uses(ast.NodeVisitor):
    def __init__(self, graph, module, owner, locals=None, typed=None, receiver=None, class_id=None):
        self.graph = graph
        self.module = module
        self.owner = owner
        self.locals = locals or set()
        self.typed = typed or {}
        self.receiver = receiver
        self.class_id = class_id
        self.in_type = False

    def resolve(self, node):
        name = dotted(node)
        if not name:
            return None
        variable, _, member = name.partition('.')
        if variable == self.receiver and member:
            first, _, rest = member.partition('.')
            target = self.class_id + '.' + first
            if not rest:
                return target if target in self.graph.nodes else None
            type_id = self.graph.collaborators.get(target)
            target = type_id + '.' + rest if type_id else None
            return target if target in self.graph.nodes else None
        if variable in self.locals:
            type_id = self.typed.get(variable)
            target = type_id + '.' + member if member and type_id else None
            return target if target in self.graph.nodes else None
        return self.graph.module_name(self.module, name, self.in_type)

    def reference(self, node, kind):
        target = self.resolve(node)
        if self.in_type:
            kind = 'type'
        elif kind == 'call' and target and self.graph.nodes[target]['kind'] == 'class':
            kind = 'new'
        self.graph.link(self.owner, target, kind, node.lineno)

    def annotation(self, expression, line=None):
        if not expression:
            return
        if isinstance(expression, ast.Constant) and isinstance(expression.value, str):
            try:
                expression = ast.parse(expression.value, mode='eval').body
            except (SyntaxError, RecursionError):
                return
            ast.increment_lineno(expression, (line or 1) - 1)
        previous = self.in_type
        self.in_type = True
        self.visit(expression)
        self.in_type = previous

    def visit_Call(self, node):
        if isinstance(node.func, (ast.Name, ast.Attribute)):
            self.reference(node.func, 'call')
            if isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Attribute):
                self.visit(node.func.value)
        else:
            self.visit(node.func)
        for argument in [*node.args, *node.keywords]:
            self.visit(argument)

    def visit_Attribute(self, node):
        self.reference(node, 'write' if isinstance(node.ctx, (ast.Store, ast.Del)) else 'read')
        if isinstance(node.value, ast.Attribute) or not dotted(node.value):
            self.visit(node.value)

    def visit_Name(self, node):
        if self.in_type or isinstance(node.ctx, ast.Load):
            self.reference(node, 'read')

    def visit_AnnAssign(self, node):
        self.annotation(node.annotation, node.lineno)
        self.visit(node.target)
        if node.value:
            self.visit(node.value)

    def visit_TypeAlias(self, node):
        self.annotation(node.value, node.lineno)

    def visit_FunctionDef(self, node):
        return

    visit_AsyncFunctionDef = visit_FunctionDef
    visit_ClassDef = visit_FunctionDef
    visit_Lambda = visit_FunctionDef


def analyze_function(graph, module, function, owner, class_id=None):
    params = arguments(function)
    positional = function.args.posonlyargs + function.args.args
    receiver = positional[0].arg if class_id and positional and not graph.nodes[owner].get('static') else None
    types = {}
    for argument in params:
        target = graph.module_name(module, annotation_name(argument.annotation), True)
        if target and graph.nodes[target]['kind'] == 'class':
            types[argument.arg] = target
    # A parameter reassigned anywhere in its body has no stable receiver type.
    for node in walk_body(function.body):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            types.pop(node.id, None)
    declaration = Uses(graph, module, owner)
    for argument in params:
        declaration.annotation(argument.annotation, argument.lineno)
    declaration.annotation(function.returns, function.lineno)
    for item in [*function.decorator_list, *function.args.defaults, *filter(None, function.args.kw_defaults)]:
        declaration.visit(item)
    uses = Uses(graph, module, owner, local_bindings(function), types, receiver, class_id)
    for statement in function.body:
        uses.visit(statement)


def analyze_module(graph, module, tree):
    for statement, type_only in module_statements(tree):
        for _, request, absolute in import_bindings(module, statement):
            target = graph.module_symbol(absolute, type_only)
            if not target and isinstance(statement, ast.ImportFrom):
                target = graph.module_symbol(request.rpartition('.')[0], type_only)
            if target:
                graph.link(module.id, target.split('#')[0], 'type' if type_only else 'import', statement.lineno)
        if isinstance(statement, FUNCTIONS):
            analyze_function(graph, module, statement, module.definitions[statement.name])
        elif isinstance(statement, ast.ClassDef):
            id = module.definitions[statement.name]
            uses = Uses(graph, module, id)
            for base in statement.bases:
                uses.annotation(base, base.lineno)
            for item in [*statement.decorator_list, *statement.keywords]:
                uses.visit(item)
            for child in statement.body:
                if isinstance(child, FUNCTIONS):
                    analyze_function(graph, module, child, id + '.' + child.name, id)
                else:
                    target = child.target if isinstance(child, ast.AnnAssign) else None
                    owner = id + '.' + target.id if isinstance(target, ast.Name) else id
                    Uses(graph, module, owner).visit(child)
        elif isinstance(statement, (ast.Assign, ast.AnnAssign, ast.TypeAlias)):
            target = statement.targets[0] if isinstance(statement, ast.Assign) and len(statement.targets) == 1 else getattr(statement, 'target', None)
            if isinstance(statement, ast.TypeAlias):
                target = statement.name
            owner = module.definitions.get(target.id, module.id) if isinstance(target, ast.Name) else module.id
            Uses(graph, module, owner).visit(statement)
        elif not isinstance(statement, (ast.Import, ast.ImportFrom)):
            Uses(graph, module, module.id).visit(statement)


def selected_files(root, sources):
    modules = {}
    packages = set()
    for source in sources:
        selected = (root / source).resolve(strict=True)
        relative = selected.relative_to(root)
        if relative.parts and (selected.is_dir() or len(relative.parts) > 1):
            packages.add(relative.parts[0])
        if selected.is_dir():
            files = []
            for directory, subdirs, filenames in os.walk(selected):
                subdirs[:] = sorted(name for name in subdirs if not name.startswith('.') and name not in EXCLUDED_DIRS)
                files.extend(Path(directory) / name for name in filenames if name.endswith('.py'))
            prefix = selected.parent if selected != root else root
        elif selected.suffix == '.py':
            files = [selected]
            prefix = selected.parent
        else:
            raise ValueError(f'Source must be a Python file or directory: {source}')
        for file in files:
            if file.is_symlink():
                continue
            id = file.relative_to(root).as_posix()
            name = file.relative_to(prefix).with_suffix('').parts
            full = file.relative_to(root).with_suffix('').parts
            if name[-1] == '__init__':
                name, full = name[:-1], full[:-1]
                package = name
            else:
                package = name[:-1]
            modules.setdefault(id, ('.'.join(name), '.'.join(full), '.'.join(package)))
    return modules, packages


def parse(root, id):
    with tokenize.open(root / id) as file, warnings.catch_warnings():
        warnings.simplefilter('ignore', SyntaxWarning)
        return ast.parse(file.read(), filename=id)


def extract(root, sources):
    root = Path(root).resolve(strict=True)
    selected, packages = selected_files(root, sorted(sources))
    graph = Graph(root)
    aliases = defaultdict(list)
    explicit_paths = {(root / name).resolve() for name in sources}
    for id, (name, full, package) in sorted(selected.items()):
        try:
            tree = parse(root, id)
        except (SyntaxError, UnicodeError, RecursionError) as error:
            line = getattr(error, 'lineno', None)
            graph.skipped.append(id + (f':{line}' if line else ''))
            continue
        location = Path(id)
        # A product can implement testing as a feature. A name alone cannot
        # distinguish production test-run handlers from pytest modules.
        if root / id not in explicit_paths and TEST_FILE.search(location.name):
            if location.name in {'conftest.py', 'tests.py', 'fixtures.py'} or any(
                (isinstance(node, FUNCTIONS) and node.name.startswith('test_')) or
                (isinstance(node, ast.ClassDef) and any(
                    (dotted(base) or '').endswith('TestCase') for base in node.bases
                ))
                for node in ast.walk(tree)
            ):
                continue
        graph.node(id, location.name, 'file', graph.container(location.parent, packages))
        module = Module(id, name, package)
        graph.modules[id] = module
        for alias in {name, full} - {''}:
            aliases[alias].append(module)
        declare_module(graph, module, tree)
    if not graph.modules:
        raise ValueError('No Python implementation files in the selected sources.')
    graph.names = {alias: modules[0] for alias, modules in aliases.items() if len(modules) == 1}
    for module in graph.modules.values():
        for id, names in module.fields.items():
            if len(names) == 1:
                target = graph.module_name(module, next(iter(names)), True)
                if target and graph.nodes[target]['kind'] == 'class':
                    graph.collaborators[id] = target
    for module in graph.modules.values():
        analyze_module(graph, module, parse(root, module.id))
    return graph.payload(), graph.skipped


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--source', action='append', required=True, help='Repository-relative path (repeatable)')
    parser.add_argument('--out', type=Path, required=True)
    options = parser.parse_args()
    if options.out.suffix != '.json' or any(Path(source).is_absolute() for source in options.source):
        parser.error('Use a .json output and repository-relative sources.')
    try:
        graph, skipped = extract(options.root, options.source)
        options.out.write_text(json.dumps(graph, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    except (OSError, ValueError) as error:
        parser.exit(1, f'{error}\n')
    for location in skipped:
        print(f'Skipped Python source at {location}', file=sys.stderr)
    print(f"{len(graph['nodes'])} nodes, {len(graph['links'])} links, {len(skipped)} files skipped")


if __name__ == '__main__':
    main()
