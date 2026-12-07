// testcases lists the cases of Go tests, read with go/ast: for each Test function, the cases of the
// tables it ranges over (a slice or map literal of structs, each named by a field such as `name`,
// `desc` or `title`, or by its map key) and the subtests it starts with a literal name
// (`t.Run("name", func…)`, nested ones joined with "/"). A Test function with neither is one case
// of its own.
//
//	testcases -C <clone> -rev <commit> -all          every _test.go of the commit (vendor/ and testdata/ left out)
//	testcases -C <clone> -rev <commit> <path>...     those files of the commit
//	testcases -repo <owner/name> -rev <commit> <path>...   the same, read from GitHub with `gh`
//
// `-names` leaves out the sources: names and lines only, for a list of every test. `-in a,b` keeps
// `-all` to the test files right in those folders (a package's tests). `-decls` reads the given
// files' functions instead, tests or not: each `{name, line, end}` with no cases, a method named
// `Type.Method`.
//
// Prints a JSON array, one entry per file: {path, missing?, error?, funcs: [{name, line, end, rest,
// cases: [{name, line, end, src, body, fields: [[key, value], ...]}]}]}. Lines count from 1. `src`
// is the case's source with its spacing collapsed (what tells a changed case), `body` the same
// without its name (what tells a renamed one), `rest` the function's source with its cases cut out
// (what tells that the steps around them changed). Only the standard library is used.
package main

import (
	"bufio"
	"encoding/json"
	"flag"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"os"
	"os/exec"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unicode"
)

type Case struct {
	Name   string      `json:"name"`
	Line   int         `json:"line"`
	End    int         `json:"end"`
	Src    string      `json:"src,omitempty"`
	Body   string      `json:"body,omitempty"`
	Fields [][2]string `json:"fields,omitempty"`
}

type Func struct {
	Name  string `json:"name"`
	Line  int    `json:"line"`
	End   int    `json:"end"`
	Rest  string `json:"rest,omitempty"`
	Cases []Case `json:"cases"`
}

type File struct {
	Path    string `json:"path"`
	Missing bool   `json:"missing,omitempty"`
	Error   string `json:"error,omitempty"`
	Funcs   []Func `json:"funcs"`
}

func main() {
	dir := flag.String("C", "", "the clone")
	repo := flag.String("repo", "", "owner/name, read from GitHub when there is no clone")
	rev := flag.String("rev", "", "the commit")
	all := flag.Bool("all", false, "every test file of the commit")
	names := flag.Bool("names", false, "names and lines only (no sources)")
	in := flag.String("in", "", "with -all: only the test files right in these folders (comma-separated)")
	decls := flag.Bool("decls", false, "the files' functions, with their lines, instead of test cases")
	flag.Parse()
	if *rev == "" || (*dir == "" && *repo == "") {
		fmt.Fprintln(os.Stderr, "usage: testcases (-C <clone> | -repo <owner/name>) -rev <commit> (-all | <path>...)")
		os.Exit(2)
	}
	paths := flag.Args()
	if *all {
		if *dir == "" {
			fmt.Fprintln(os.Stderr, "-all needs a clone (-C)")
			os.Exit(2)
		}
		var err error
		if paths, err = testFiles(*dir, *rev, *in); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	var srcs map[string][]byte
	var err error
	if *dir != "" {
		srcs, err = readGit(*dir, *rev, paths)
	} else {
		srcs = readGitHub(*repo, *rev, paths)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	out := make([]File, len(paths))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 8)
	for i, p := range paths {
		wg.Add(1)
		sem <- struct{}{}
		go func(i int, p string) {
			defer wg.Done()
			defer func() { <-sem }()
			src, ok := srcs[p]
			if !ok {
				out[i] = File{Path: p, Missing: true, Funcs: []Func{}}
				return
			}
			if *decls {
				out[i] = parseDecls(p, src)
				return
			}
			out[i] = parseFile(p, src)
			if *names {
				out[i].strip()
			}
		}(i, p)
	}
	wg.Wait()
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(out); err != nil {
		os.Exit(1)
	}
}

// testFiles: the commit's _test.go files, outside vendor/ and testdata/; with `in`, only those right
// in one of its folders (comma-separated).
func testFiles(dir, rev, in string) ([]string, error) {
	keep := map[string]bool{}
	for _, d := range strings.Split(in, ",") {
		if d = strings.TrimSuffix(d, "/"); d != "" {
			keep[d] = true
		}
	}
	cmd := exec.Command("git", "-C", dir, "ls-tree", "-r", "-z", "--name-only", rev)
	b, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("git ls-tree %s: %v", rev, err)
	}
	var paths []string
	for _, p := range strings.Split(string(b), "\x00") {
		if !strings.HasSuffix(p, "_test.go") || p == "" {
			continue
		}
		if strings.HasPrefix(p, "vendor/") || strings.Contains(p, "/vendor/") || strings.Contains(p, "testdata/") {
			continue
		}
		if len(keep) > 0 {
			d := "."
			if k := strings.LastIndex(p, "/"); k >= 0 {
				d = p[:k]
			}
			if !keep[d] {
				continue
			}
		}
		paths = append(paths, p)
	}
	return paths, nil
}

// readGit reads the files of the commit through one `git cat-file --batch`; a file the commit
// doesn't have is left out of the map.
func readGit(dir, rev string, paths []string) (map[string][]byte, error) {
	cmd := exec.Command("git", "-C", dir, "cat-file", "--batch")
	in, _ := cmd.StdinPipe()
	outp, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	go func() {
		w := bufio.NewWriter(in)
		for _, p := range paths {
			fmt.Fprintf(w, "%s:%s\n", rev, p)
		}
		w.Flush()
		in.Close()
	}()
	r := bufio.NewReader(outp)
	srcs := map[string][]byte{}
	for _, p := range paths {
		head, err := r.ReadString('\n')
		if err != nil {
			return nil, fmt.Errorf("git cat-file: %v", err)
		}
		// "<name> missing" (the name may hold spaces), or "<sha> <type> <size>".
		if strings.HasSuffix(head, " missing\n") || strings.HasSuffix(head, " ambiguous\n") {
			continue
		}
		f := strings.Fields(head)
		n, err := strconv.Atoi(f[len(f)-1])
		if len(f) != 3 || err != nil {
			return nil, fmt.Errorf("git cat-file: %q", head)
		}
		b := make([]byte, n+1)
		if _, err := io.ReadFull(r, b); err != nil {
			return nil, err
		}
		if f[1] == "blob" {
			srcs[p] = b[:n]
		}
	}
	cmd.Wait()
	return srcs, nil
}

// readGitHub reads the files with `gh api`, a few at a time; one GitHub doesn't have is left out.
func readGitHub(repo, rev string, paths []string) map[string][]byte {
	srcs := map[string][]byte{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	sem := make(chan struct{}, 6)
	for _, p := range paths {
		wg.Add(1)
		sem <- struct{}{}
		go func(p string) {
			defer wg.Done()
			defer func() { <-sem }()
			parts := strings.Split(p, "/")
			for i, s := range parts {
				parts[i] = urlPart(s)
			}
			b, err := exec.Command("gh", "api", "-H", "Accept: application/vnd.github.raw", fmt.Sprintf("repos/%s/contents/%s?ref=%s", repo, strings.Join(parts, "/"), rev)).Output()
			if err != nil {
				return
			}
			mu.Lock()
			srcs[p] = b
			mu.Unlock()
		}(p)
	}
	wg.Wait()
	return srcs
}

func urlPart(s string) string {
	var b strings.Builder
	for _, c := range []byte(s) {
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.IndexByte("-._~", c) >= 0 {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// ---- reading one file ---------------------------------------------------------------------------

type reader struct {
	fset *token.FileSet
	src  []byte
}

var space = regexp.MustCompile(`\s+`)

// text: the source from..to with its spacing collapsed.
func (r *reader) text(from, to token.Pos) string {
	a, b := r.fset.Position(from).Offset, r.fset.Position(to).Offset
	if a < 0 || b > len(r.src) || a > b {
		return ""
	}
	return strings.TrimSpace(space.ReplaceAllString(string(r.src[a:b]), " "))
}

func (r *reader) line(p token.Pos) int { return r.fset.Position(p).Line }

func parseFile(path string, src []byte) File {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, path, src, 0)
	if err != nil {
		return File{Path: path, Error: err.Error(), Funcs: []Func{}}
	}
	r := &reader{fset: fset, src: src}
	out := File{Path: path, Funcs: []Func{}}
	for _, d := range f.Decls {
		fd, ok := d.(*ast.FuncDecl)
		if !ok || fd.Body == nil || !isTestName(fd.Name.Name) {
			continue
		}
		out.Funcs = append(out.Funcs, r.testFunc(fd))
	}
	return out
}

// parseDecls: every function of the file with its lines, methods as `Type.Method`.
func parseDecls(path string, src []byte) File {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, path, src, parser.SkipObjectResolution)
	if err != nil {
		return File{Path: path, Error: err.Error(), Funcs: []Func{}}
	}
	out := File{Path: path, Funcs: []Func{}}
	for _, d := range f.Decls {
		fd, ok := d.(*ast.FuncDecl)
		if !ok {
			continue
		}
		name := fd.Name.Name
		if fd.Recv != nil && len(fd.Recv.List) == 1 {
			name = recvName(fd.Recv.List[0].Type) + "." + name
		}
		out.Funcs = append(out.Funcs, Func{Name: name, Line: fset.Position(fd.Pos()).Line, End: fset.Position(fd.End()).Line, Cases: []Case{}})
	}
	return out
}

// isTestName: Test, TestX, Test_x (not Testify, nor TestMain, which sets the tests up).
func isTestName(n string) bool {
	if n == "TestMain" {
		return false
	}
	if !strings.HasPrefix(n, "Test") {
		return false
	}
	if len(n) == 4 {
		return true
	}
	c := []rune(n[4:])[0]
	return !unicode.IsLower(c)
}

type span struct{ from, to token.Pos }

func (r *reader) testFunc(fd *ast.FuncDecl) Func {
	fn := Func{Name: fd.Name.Name, Line: r.line(fd.Pos()), End: r.line(fd.End()), Cases: []Case{}}
	if fd.Recv != nil && len(fd.Recv.List) == 1 {
		fn.Name = recvName(fd.Recv.List[0].Type) + "." + fn.Name
	}
	var cut []span
	seen := map[*ast.CompositeLit]bool{}
	// The tables the function ranges over: a literal right in the range, or one a variable holds.
	ast.Inspect(fd.Body, func(n ast.Node) bool {
		rs, ok := n.(*ast.RangeStmt)
		if !ok {
			return true
		}
		lit := tableOf(rs.X)
		if lit == nil || seen[lit] {
			return true
		}
		cases := r.tableCases(lit, startsRun(rs.Body))
		if len(cases) == 0 {
			return true
		}
		seen[lit] = true
		for _, c := range cases {
			fn.Cases = append(fn.Cases, c.Case)
			cut = append(cut, c.span)
		}
		return true
	})
	// Subtests with a literal name, nested ones as "outer/inner".
	var subtests func(body *ast.BlockStmt, prefix string)
	subtests = func(body *ast.BlockStmt, prefix string) {
		ast.Inspect(body, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok || len(call.Args) != 2 {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || sel.Sel.Name != "Run" {
				return true
			}
			fl, ok := call.Args[1].(*ast.FuncLit)
			if !ok {
				return true
			}
			name, ok := literal(call.Args[0])
			if !ok {
				return true
			}
			full := prefix + name
			src := r.text(call.Pos(), call.End())
			body := r.text(fl.Body.Pos(), fl.Body.End())
			fn.Cases = append(fn.Cases, Case{Name: full, Line: r.line(call.Pos()), End: r.line(call.End()), Src: src, Body: body, Fields: [][2]string{}})
			cut = append(cut, span{call.Pos(), call.End()})
			subtests(fl.Body, full+"/")
			return false
		})
	}
	subtests(fd.Body, "")
	fn.Rest = r.rest(fd, cut)
	sort.SliceStable(fn.Cases, func(i, j int) bool { return fn.Cases[i].Line < fn.Cases[j].Line })
	return fn
}

func recvName(e ast.Expr) string {
	switch x := e.(type) {
	case *ast.StarExpr:
		return recvName(x.X)
	case *ast.Ident:
		return x.Name
	case *ast.IndexExpr:
		return recvName(x.X)
	}
	return "?"
}

// rest: the function's source with the cut spans (cases) taken out, spacing collapsed. Nested spans
// (a subtest inside a subtest) are covered by their outer one.
func (r *reader) rest(fd *ast.FuncDecl, cut []span) string {
	sort.Slice(cut, func(i, j int) bool { return cut[i].from < cut[j].from })
	var b strings.Builder
	at := fd.Pos()
	for _, s := range cut {
		if s.from < at {
			continue
		}
		b.WriteString(r.text(at, s.from))
		b.WriteString(" … ")
		at = s.to
	}
	b.WriteString(r.text(at, fd.End()))
	return b.String()
}

// tableOf: the composite literal a range goes over, directly or through the variable that holds it.
func tableOf(x ast.Expr) *ast.CompositeLit {
	switch e := x.(type) {
	case *ast.CompositeLit:
		return e
	case *ast.Ident:
		if e.Obj == nil {
			return nil
		}
		switch d := e.Obj.Decl.(type) {
		case *ast.AssignStmt:
			for i, l := range d.Lhs {
				if id, ok := l.(*ast.Ident); ok && id.Name == e.Name && i < len(d.Rhs) {
					lit, _ := unparen(d.Rhs[i]).(*ast.CompositeLit)
					return lit
				}
			}
		case *ast.ValueSpec:
			for i, n := range d.Names {
				if n.Name == e.Name && i < len(d.Values) {
					lit, _ := unparen(d.Values[i]).(*ast.CompositeLit)
					return lit
				}
			}
		}
	}
	return nil
}

func unparen(e ast.Expr) ast.Expr {
	for {
		p, ok := e.(*ast.ParenExpr)
		if !ok {
			return e
		}
		e = p.X
	}
}

type tableCase struct {
	Case
	span
}

// The fields that name a case, lowercased.
var nameKeys = map[string]bool{"name": true, "testname": true, "casename": true, "desc": true, "description": true, "title": true, "scenario": true, "label": true, "summary": true, "purpose": true, "msg": true, "message": true, "should": true, "when": true, "condition": true, "situation": true}

// tableCases: one case per element of a slice or map literal. Data merely ranged over (rows put into
// a store) is not a table of cases: one counts when its loop starts subtests (`runs`), or when its
// elements are struct literals with a name. Elements that are not struct literals (`"1": East`, a
// list of strings) count only with `runs`, named by their key or their own text.
func (r *reader) tableCases(lit *ast.CompositeLit, runs bool) []tableCase {
	var out []tableCase
	anyNamed := false
	for i, el := range lit.Elts {
		key := ""
		hasKey := false
		if kv, ok := el.(*ast.KeyValueExpr); ok {
			key, hasKey = literal(kv.Key)
			if hasKey && key == "" {
				key = `""`
			}
			if !hasKey {
				key = r.text(kv.Key.Pos(), kv.Key.End())
			}
			el = kv.Value
		}
		v := unparen(el)
		if u, ok := v.(*ast.UnaryExpr); ok && u.Op == token.AND {
			v = u.X
		}
		cl, ok := v.(*ast.CompositeLit)
		if !ok {
			if !runs {
				return nil
			}
			from, to := lit.Elts[i].Pos(), lit.Elts[i].End()
			val := r.text(el.Pos(), el.End())
			name := key
			if name == "" {
				if s, ok := literal(el); ok {
					name = s
				} else {
					name = val
				}
			}
			c := Case{Name: name, Line: r.line(from), End: r.line(to), Src: r.text(from, to), Body: val, Fields: [][2]string{{"", val}}}
			out = append(out, tableCase{c, span{from, to}})
			continue
		}
		c := Case{Line: r.line(cl.Pos()), End: r.line(cl.End()), Fields: [][2]string{}}
		var body []string
		named := false
		for j, f := range cl.Elts {
			if kv, ok := f.(*ast.KeyValueExpr); ok {
				k := r.text(kv.Key.Pos(), kv.Key.End())
				val := r.text(kv.Value.Pos(), kv.Value.End())
				if s, ok := literal(kv.Value); ok && !named && nameKeys[strings.ToLower(k)] {
					c.Name, named = s, true
					continue
				}
				c.Fields = append(c.Fields, [2]string{k, val})
				body = append(body, k+": "+val)
				continue
			}
			val := r.text(f.Pos(), f.End())
			if s, ok := literal(f); ok && j == 0 && !named && key == "" {
				c.Name, named = s, true
				continue
			}
			c.Fields = append(c.Fields, [2]string{"", val})
			body = append(body, val)
		}
		if key != "" {
			if named {
				c.Name = key + " " + c.Name
			} else {
				c.Name, named = key, true
			}
		}
		if named {
			anyNamed = true
		} else {
			c.Name = fmt.Sprintf("#%d", i+1)
		}
		from := el.Pos()
		if kv, ok := lit.Elts[i].(*ast.KeyValueExpr); ok {
			from = kv.Pos()
		}
		c.Line = r.line(from)
		c.Src = r.text(from, lit.Elts[i].End())
		c.Body = strings.Join(body, ", ")
		out = append(out, tableCase{c, span{from, lit.Elts[i].End()}})
	}
	if !runs && !anyNamed {
		return nil
	}
	return out
}

// startsRun: the loop body starts a subtest (`t.Run(…, func…)`, `s.Run`).
func startsRun(body *ast.BlockStmt) bool {
	found := false
	ast.Inspect(body, func(n ast.Node) bool {
		if call, ok := n.(*ast.CallExpr); ok && len(call.Args) == 2 {
			if sel, ok := call.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "Run" {
				if _, ok := call.Args[1].(*ast.FuncLit); ok {
					found = true
				}
			}
		}
		return !found
	})
	return found
}

// literal: the value of a string literal, or of literals joined with +.
func literal(e ast.Expr) (string, bool) {
	switch x := unparen(e).(type) {
	case *ast.BasicLit:
		if x.Kind != token.STRING {
			return "", false
		}
		s, err := strconv.Unquote(x.Value)
		return s, err == nil
	case *ast.BinaryExpr:
		if x.Op != token.ADD {
			return "", false
		}
		a, ok1 := literal(x.X)
		b, ok2 := literal(x.Y)
		return a + b, ok1 && ok2
	}
	return "", false
}

// strip leaves names and lines only: what a list of every test needs.
func (f *File) strip() {
	for i := range f.Funcs {
		f.Funcs[i].Rest = ""
		for j := range f.Funcs[i].Cases {
			c := &f.Funcs[i].Cases[j]
			c.Src, c.Body, c.Fields = "", "", nil
		}
	}
}
