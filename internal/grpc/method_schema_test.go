package grpc

import (
	"strings"
	"testing"
)

func TestMethodSchemaUsesQualifiedNamesAndFiniteReferences(t *testing.T) {
	root := t.TempDir()
	a := writeTestProto(t, root, "a.proto", `package alpha;
 enum Kind { UNKNOWN = 0; CAT = 1; }
 message Node {
   // Logical name
   optional string display_name = 1;
   map<string, Node> children = 2;
   oneof variant { Kind kind = 3; int64 id = 4; }
   repeated Node siblings = 5;
 }
 message Empty {}
 // Returns nothing
 service Lab {
   // Check a node
   rpc Echo (Node) returns (Empty);
 }`)
	b := writeTestProto(t, root, "b.proto", `package beta;
 message Other {}
 service Lab { rpc Echo (Other) returns (Other); }`)
	c := NewCaller()
	files, err := c.parser.ParseFilesWithProject("A", []string{a, b}, []string{root})
	if err != nil {
		t.Fatal(err)
	}
	if files[0].Services[0].Methods[0].ServiceName != "alpha.Lab" {
		t.Fatal(files)
	}
	if _, err := c.MethodSchema("A", "Lab", "Echo"); err == nil || !strings.Contains(err.Error(), "ambiguous") {
		t.Fatalf("service ambiguity: %v", err)
	}
	if _, err := c.MethodSchema("B", "alpha.Lab", "Echo"); err == nil {
		t.Fatal("cross-project schema")
	}
	got, err := c.MethodSchema("A", "alpha.Lab", "Echo")
	if err != nil {
		t.Fatal(err)
	}
	if got.Input != "alpha.Node" || got.Output != "alpha.Empty" || len(got.Messages) != 2 || got.Messages[got.Output] == nil || got.Comment != "Check a node" {
		t.Fatalf("%+v", got)
	}
	f := got.Messages[got.Input]
	if len(f) != 5 || f[0].Number != 1 || f[0].JSONName != "displayName" || f[0].Comment != "Logical name" || f[0].Rule != "optional" || f[0].Oneof != "" ||
		f[1].Message != "alpha.Node" || f[1].Type != "map<string, alpha.Node>" || f[1].Rule != "" ||
		f[2].Oneof != "variant" || f[2].Type != "alpha.Kind" || len(f[2].Values) != 2 || f[2].Values[1] != "CAT = 1" ||
		f[3].Type != "int64" || f[4].Rule != "repeated" {
		t.Fatalf("%+v", f)
	}
	if _, err = c.parser.ParseFilesWithProject("B", []string{b}, []string{root}); err != nil {
		t.Fatal(err)
	}
	other, err := c.MethodSchema("B", "Lab", "Echo")
	if err != nil || other.Input != "beta.Other" || len(other.Messages) != 1 {
		t.Fatalf("unique legacy name: %+v, %v", other, err)
	}
}
